import crypto from "node:crypto";
import {
  db,
  requests,
  requestItems,
  requestRecipients,
  merchants,
  merchantHours,
  products,
  productAliases,
  notificationJobs,
  consents,
  messages,
} from "@/db";
import { and, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { isMerchantOpenNow, normalizeArabic, sanitizeText } from "@/lib/arabic";
import { processDueNotificationJobs } from "@/lib/notifications";
import { recordAudit } from "@/lib/privacy";

export interface RequestItemInput {
  productId?: string | null;
  rawText: string;
  qty: number;
}

export interface CreateRequestResult {
  ok: boolean;
  code?: string;
  message?: string;
  requestId?: string;
  recipientCount?: number;
  status?: string;
}

export async function expireStaleRequests() {
  const now = new Date();
  const expiredRows = await db
    .update(requests)
    .set({ status: "expired" })
    .where(
      and(
        inArray(requests.status, [
          "submitted",
          "distributing",
          "awaiting_responses",
          "partially_answered",
        ]),
        lte(requests.expiresAt, now)
      )
    )
    .returning({ id: requests.id });

  if (expiredRows.length > 0) {
    const reqIds = expiredRows.map((r) => r.id);
    const closedRecips = await db
      .update(requestRecipients)
      .set({ state: "closed" })
      .where(
        and(
          inArray(requestRecipients.requestId, reqIds),
          inArray(requestRecipients.state, ["pending", "seen"])
        )
      )
      .returning({ id: requestRecipients.id });

    if (closedRecips.length > 0) {
      await db
        .update(notificationJobs)
        .set({ status: "expired" })
        .where(
          and(
            inArray(
              notificationJobs.recipientId,
              closedRecips.map((r) => r.id)
            ),
            inArray(notificationJobs.status, ["queued", "retry_scheduled"])
          )
        );
    }
  }
}

export async function findBlockedMatch(items: RequestItemInput[]): Promise<string | null> {
  const blockedProducts = await db
    .select({
      id: products.id,
      tradeNameAr: products.tradeNameAr,
      tradeNameEn: products.tradeNameEn,
      activeIngredient: products.activeIngredient,
    })
    .from(products)
    .where(eq(products.isBlocked, true));

  const blockedIds = blockedProducts.map((p) => p.id);
  const blockedAliases =
    blockedIds.length > 0
      ? await db
          .select({ productId: productAliases.productId, aliasNormalized: productAliases.aliasNormalized })
          .from(productAliases)
          .where(inArray(productAliases.productId, blockedIds))
      : [];

  for (const item of items) {
    if (item.productId && blockedIds.includes(item.productId)) {
      return item.rawText;
    }
    const norm = normalizeArabic(item.rawText);
    if (!norm) continue;
    for (const bp of blockedProducts) {
      const candidates = [
        normalizeArabic(bp.tradeNameAr),
        normalizeArabic(bp.tradeNameEn),
        normalizeArabic(bp.activeIngredient),
      ];
      if (candidates.some((c) => c && (norm.includes(c) || c.includes(norm)))) {
        return item.rawText;
      }
    }
    for (const al of blockedAliases) {
      if (al.aliasNormalized && norm.includes(al.aliasNormalized)) {
        return item.rawText;
      }
    }
  }
  return null;
}

export async function createRequestTransaction(params: {
  userId: string;
  areaId: string;
  clientUuid: string;
  note?: string;
  items: RequestItemInput[];
  merchantType?: string;
  baseUrl?: string;
}): Promise<CreateRequestResult> {
  await expireStaleRequests();

  // 1. Idempotency check by clientUuid
  const [existing] = await db
    .select({ id: requests.id, status: requests.status, userId: requests.userId })
    .from(requests)
    .where(eq(requests.clientUuid, params.clientUuid))
    .limit(1);

  if (existing) {
    if (existing.userId !== params.userId) {
      return { ok: false, code: "CONFLICT", message: "معرّف الطلب مستخدم مسبقاً" };
    }
    const recips = await db
      .select({ id: requestRecipients.id })
      .from(requestRecipients)
      .where(eq(requestRecipients.requestId, existing.id));
    return {
      ok: true,
      requestId: existing.id,
      recipientCount: recips.length,
      status: existing.status,
    };
  }

  // 2. Law 151/2020 Consent Check
  const [consent] = await db
    .select({ id: consents.id })
    .from(consents)
    .where(
      and(
        eq(consents.userId, params.userId),
        eq(consents.purpose, "health_data_inquiry"),
        isNull(consents.revokedAt)
      )
    )
    .limit(1);

  if (!consent) {
    return {
      ok: false,
      code: "CONSENT_REQUIRED",
      message: "يلزم الموافقة الصريحة على سياسة حماية البيانات الصحية (قانون 151 لسنة 2020) قبل إرسال أول طلب.",
    };
  }

  // 3. Validate items & controlled substances blocklist
  const cleanItems = params.items
    .map((it) => ({
      productId: it.productId ?? null,
      rawText: sanitizeText(it.rawText, 160),
      qty: Math.min(Math.max(Number(it.qty) || 1, 1), 20),
    }))
    .filter((it) => it.rawText.length >= 2);

  if (cleanItems.length === 0) {
    return { ok: false, code: "INVALID_ITEMS", message: "اكتب اسم دواء واحد على الأقل" };
  }

  const blockedTerm = await findBlockedMatch(cleanItems);
  if (blockedTerm) {
    await recordAudit({
      actorId: params.userId,
      action: "blocked_substance_attempt",
      entity: "request",
      entityId: params.clientUuid,
      metadata: { reason: "controlled_substance_blocklist" },
    });
    return {
      ok: false,
      code: "CONTROLLED_SUBSTANCE_BLOCKED",
      message:
        "هذا الصنف من أدوية الجدول أو المواد الخاضعة للرقابة — لا يمكن الاستعلام عنه إلكترونياً. روح للصيدلية مباشرة بالروشتة الطبية.",
    };
  }

  // 4. Rate limit: max 5 requests per hour per user
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const [{ count: recentCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(requests)
    .where(and(eq(requests.userId, params.userId), gte(requests.createdAt, oneHourAgo)));

  if (recentCount >= 5) {
    return {
      ok: false,
      code: "RATE_LIMIT_EXCEEDED",
      message: "تجاوزت الحد المسموح (5 طلبات في الساعة). حاول مرة أخرى لاحقاً.",
    };
  }

  // 5. Find ALL eligible verified, accepting, non-busy, currently open pharmacies in area
  const now = new Date();
  const merchantType = params.merchantType ?? "pharmacy";
  const candidates = await db
    .select()
    .from(merchants)
    .where(
      and(
        eq(merchants.areaId, params.areaId),
        eq(merchants.type, merchantType),
        eq(merchants.status, "verified"),
        eq(merchants.acceptingRequests, true),
        or(isNull(merchants.busyUntil), lte(merchants.busyUntil, now))
      )
    );

  const candidateIds = candidates.map((m) => m.id);
  const allHours =
    candidateIds.length > 0
      ? await db
          .select()
          .from(merchantHours)
          .where(inArray(merchantHours.merchantId, candidateIds))
      : [];

  const openMerchants = candidates.filter((m) => {
    const hrs = allHours.filter((h) => h.merchantId === m.id);
    // If pharmacy has schedule rows, enforce Cairo local time check; otherwise treat as open if accepting
    return hrs.length === 0 ? true : isMerchantOpenNow(hrs, now);
  });

  if (openMerchants.length === 0) {
    return {
      ok: false,
      code: "NO_OPEN_PHARMACIES",
      message: "لا توجد صيدليات موثقة مفتوحة حالياً في منطقتك. جرّب لاحقاً أو في حالة الطوارئ اتصل بالإسعاف 123.",
    };
  }

  // 6. Atomic Transaction: Create Request + Items + Recipients + Notification Escalation Jobs
  const expiresAt = new Date(now.getTime() + 60 * 60 * 1000); // 60 minutes TTL
  const cleanNote = params.note ? sanitizeText(params.note, 300) : null;

  const created = await db.transaction(async (tx) => {
    const [reqRow] = await tx
      .insert(requests)
      .values({
        userId: params.userId,
        areaId: params.areaId,
        merchantType,
        clientUuid: params.clientUuid,
        note: cleanNote,
        status: "awaiting_responses",
        expiresAt,
      })
      .returning();

    await tx.insert(requestItems).values(
      cleanItems.map((it) => ({
        requestId: reqRow.id,
        productId: it.productId,
        rawText: it.rawText,
        qty: it.qty,
      }))
    );

    const recipRows = await tx
      .insert(requestRecipients)
      .values(
        openMerchants.map((m) => ({
          requestId: reqRow.id,
          merchantId: m.id,
          state: "pending",
          notifiedAt: now,
        }))
      )
      .returning();

    // Schedule escalation ladder jobs for EVERY recipient
    const jobValues: Array<typeof notificationJobs.$inferInsert> = [];
    const step3At = new Date(now.getTime() + 3 * 60 * 1000);
    const step7At = new Date(now.getTime() + 7 * 60 * 1000);

    for (const rr of recipRows) {
      // Step 0: In-App + Web Push + Telegram Free
      jobValues.push(
        {
          recipientId: rr.id,
          channel: "in_app",
          step: 0,
          runAt: now,
          status: "queued",
          dedupeKey: `${rr.id}:0:in_app`,
        },
        {
          recipientId: rr.id,
          channel: "web_push",
          step: 0,
          runAt: now,
          status: "queued",
          dedupeKey: `${rr.id}:0:web_push`,
        },
        {
          recipientId: rr.id,
          channel: "telegram",
          step: 0,
          runAt: now,
          status: "queued",
          dedupeKey: `${rr.id}:0:telegram`,
        },
        // Step 3 min: WhatsApp manual pilot link for Admin if still unseen
        {
          recipientId: rr.id,
          channel: "whatsapp_manual",
          step: 3,
          runAt: step3At,
          status: "queued",
          dedupeKey: `${rr.id}:3:whatsapp_manual`,
        },
        // Step 7 min: Admin phone call escalation alert
        {
          recipientId: rr.id,
          channel: "admin_phone_escalation",
          step: 7,
          runAt: step7At,
          status: "queued",
          dedupeKey: `${rr.id}:7:admin_phone_escalation`,
        }
      );
    }

    await tx.insert(notificationJobs).values(jobValues);

    return {
      requestId: reqRow.id,
      status: reqRow.status,
      recipientCount: recipRows.length,
    };
  });

  await recordAudit({
    actorId: params.userId,
    action: "request_created",
    entity: "request",
    entityId: created.requestId,
    metadata: { recipientCount: created.recipientCount, areaId: params.areaId },
  });

  // Immediately run step-0 notification dispatch
  await processDueNotificationJobs(50, params.baseUrl ?? "");

  return {
    ok: true,
    requestId: created.requestId,
    recipientCount: created.recipientCount,
    status: created.status,
  };
}

export async function closeRequestForPatient(params: {
  requestId: string;
  userId: string;
  action: "fulfill" | "cancel";
  fulfilledRecipientId?: string;
}) {
  const [reqRow] = await db
    .select()
    .from(requests)
    .where(and(eq(requests.id, params.requestId), eq(requests.userId, params.userId)))
    .limit(1);

  if (!reqRow) {
    return { ok: false, message: "الطلب غير موجود" };
  }

  const nextStatus = params.action === "fulfill" ? "fulfilled" : "cancelled";

  await db.transaction(async (tx) => {
    await tx
      .update(requests)
      .set({
        status: nextStatus,
        outcomeFound: params.action === "fulfill" ? true : reqRow.outcomeFound,
      })
      .where(eq(requests.id, reqRow.id));

    const recips = await tx
      .select()
      .from(requestRecipients)
      .where(eq(requestRecipients.requestId, reqRow.id));

    for (const rr of recips) {
      await tx
        .update(requestRecipients)
        .set({ state: "closed" })
        .where(eq(requestRecipients.id, rr.id));

      // Cancel pending escalations
      await tx
        .update(notificationJobs)
        .set({ status: "expired" })
        .where(
          and(
            eq(notificationJobs.recipientId, rr.id),
            inArray(notificationJobs.status, ["queued", "retry_scheduled"])
          )
        );

      // Privacy rule: other pharmacies only see "الطلب اتقفل" without knowing who fulfilled it
      const isWinner = params.fulfilledRecipientId === rr.id;
      await tx.insert(messages).values({
        recipientId: rr.id,
        senderRole: "system",
        kind: "system",
        body: isWinner
          ? "المريض اختار صيدليتكم لإتمام الصرف — تم إغلاق الطلب."
          : "الطلب اتقفل.",
        clientUuid: crypto.randomUUID(),
      });
    }
  });

  await recordAudit({
    actorId: params.userId,
    action: params.action === "fulfill" ? "request_fulfilled" : "request_cancelled",
    entity: "request",
    entityId: reqRow.id,
  });

  return { ok: true, status: nextStatus };
}
