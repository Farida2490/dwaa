import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import {
  db,
  requestRecipients,
  requests,
  requestItems,
  messages,
  replyItems,
  merchants,
} from "@/db";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { verifyRecipientAccess } from "@/lib/services/access";
import { acknowledgeNotificationsForRecipient } from "@/lib/notifications";
import { sanitizeText } from "@/lib/arabic";
import { recordAudit } from "@/lib/privacy";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  const { id } = await context.params;
  const access = await verifyRecipientAccess(id, user.id);
  if (!access || access.viewerRole !== "merchant") {
    return NextResponse.json({ ok: false, message: "غير مصرح لك بالرد على هذا الطلب" }, { status: 403 });
  }

  if (["fulfilled", "cancelled", "expired"].includes(access.requestStatus) || access.recipientState === "closed") {
    return NextResponse.json({ ok: false, message: "الطلب اتقفل أو انتهت صلاحيته" }, { status: 409 });
  }

  let body: {
    clientUuid?: string;
    note?: string;
    items?: Array<{
      requestItemId: string;
      availability: "yes" | "no" | "alternative";
      availableQty?: number;
      altText?: string;
    }>;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const reqItems = await db
    .select()
    .from(requestItems)
    .where(eq(requestItems.requestId, access.requestId));

  const validItemIds = new Set(reqItems.map((it) => it.id));
  const submittedItems = (body.items ?? []).filter(
    (it) =>
      validItemIds.has(it.requestItemId) &&
      ["yes", "no", "alternative"].includes(it.availability)
  );

  if (submittedItems.length === 0) {
    return NextResponse.json({ ok: false, message: "اختر حالة التوفر لصنف واحد على الأقل" }, { status: 400 });
  }

  const clientUuid =
    body.clientUuid && /^[0-9a-f-]{36}$/i.test(body.clientUuid)
      ? body.clientUuid
      : crypto.randomUUID();

  // Build concise Arabic summary for thread
  const parts = submittedItems.map((si) => {
    const reqItem = reqItems.find((r) => r.id === si.requestItemId);
    const name = reqItem?.rawText ?? "الصنف";
    if (si.availability === "yes") {
      return `✅ ${name}: متوفر${si.availableQty ? ` (الكمية: ${si.availableQty})` : ""}`;
    }
    if (si.availability === "alternative") {
      const alt = sanitizeText(si.altText ?? "", 120);
      return `🔄 ${name}: يوجد بديل مقترح من الصيدلي${alt ? ` (${alt})` : ""}`;
    }
    return `❌ ${name}: غير متوفر حالياً`;
  });

  const extraNote = body.note ? `\nملاحظة الصيدلي: ${sanitizeText(body.note, 250)}` : "";
  const msgBody = `${parts.join("\n")}${extraNote}`;
  const now = new Date();

  await db.transaction(async (tx) => {
    const [msg] = await tx
      .insert(messages)
      .values({
        recipientId: access.recipientId,
        senderRole: "merchant",
        kind: "offer",
        body: msgBody,
        clientUuid,
      })
      .returning();

    await tx.insert(replyItems).values(
      submittedItems.map((si) => ({
        messageId: msg.id,
        requestItemId: si.requestItemId,
        availability: si.availability,
        availableQty: si.availableQty ?? null,
        altText: si.availability === "alternative" ? sanitizeText(si.altText ?? "", 120) : null,
      }))
    );

    await tx
      .update(requestRecipients)
      .set({
        state: "replied",
        seenAt: now,
        repliedAt: now,
      })
      .where(eq(requestRecipients.id, access.recipientId));

    await tx
      .update(requests)
      .set({ status: "partially_answered" })
      .where(eq(requests.id, access.requestId));

    await tx
      .update(merchants)
      .set({ lastActiveAt: now })
      .where(eq(merchants.id, access.merchantId));
  });

  await acknowledgeNotificationsForRecipient(access.recipientId);

  await recordAudit({
    actorId: user.id,
    action: "merchant_replied",
    entity: "request_recipient",
    entityId: access.recipientId,
    metadata: { merchantId: access.merchantId },
  });

  return NextResponse.json({ ok: true, state: "replied" });
}
