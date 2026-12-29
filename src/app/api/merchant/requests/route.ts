import { NextResponse } from "next/server";
import {
  db,
  merchants,
  merchantMembers,
  merchantHours,
  merchantDocuments,
  merchantChannels,
  requestItems,
  messages,
  replyItems,
} from "@/db";
import { asc, eq, inArray, sql } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { expireStaleRequests } from "@/lib/services/requests";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  await expireStaleRequests();

  const [membership] = await db
    .select({
      merchantId: merchantMembers.merchantId,
      memberRole: merchantMembers.role,
    })
    .from(merchantMembers)
    .where(eq(merchantMembers.userId, user.id))
    .limit(1);

  if (!membership) {
    return NextResponse.json({ ok: true, hasMerchant: false, merchant: null, requests: [] });
  }

  const [merchant] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.id, membership.merchantId))
    .limit(1);

  const hours = await db
    .select()
    .from(merchantHours)
    .where(eq(merchantHours.merchantId, membership.merchantId))
    .orderBy(asc(merchantHours.weekday));

  const docs = await db
    .select()
    .from(merchantDocuments)
    .where(eq(merchantDocuments.merchantId, membership.merchantId));

  const channels = await db
    .select()
    .from(merchantChannels)
    .where(eq(merchantChannels.merchantId, membership.merchantId));

  // CRITICAL ISOLATION: Query ONLY pharmacy_visible_requests view (NO user_id, NO sibling counts/recipients!)
  const visibleRowsRes = await db.execute(sql`
    SELECT
      recipient_id AS "recipientId",
      state,
      notified_at AS "notifiedAt",
      seen_at AS "seenAt",
      replied_at AS "repliedAt",
      phone_shared_at AS "phoneSharedAt",
      request_id AS "requestId",
      note,
      request_status AS "requestStatus",
      expires_at AS "expiresAt",
      created_at AS "createdAt",
      shared_patient_phone AS "sharedPatientPhone",
      shared_patient_name AS "sharedPatientName"
    FROM pharmacy_visible_requests
    WHERE merchant_id = ${membership.merchantId}
    ORDER BY
      CASE WHEN state = 'pending' THEN 0 WHEN state = 'seen' THEN 1 ELSE 2 END,
      created_at DESC
    LIMIT 40
  `);

  const visibleRows = visibleRowsRes.rows as Array<{
    recipientId: string;
    state: string;
    notifiedAt: string | null;
    seenAt: string | null;
    repliedAt: string | null;
    phoneSharedAt: string | null;
    requestId: string;
    note: string | null;
    requestStatus: string;
    expiresAt: string;
    createdAt: string;
    sharedPatientPhone: string | null;
    sharedPatientName: string | null;
  }>;

  const requestIds = [...new Set(visibleRows.map((r) => r.requestId))];
  const recipientIds = visibleRows.map((r) => r.recipientId);

  const items =
    requestIds.length > 0
      ? await db.select().from(requestItems).where(inArray(requestItems.requestId, requestIds))
      : [];

  const threadMessages =
    recipientIds.length > 0
      ? await db
          .select()
          .from(messages)
          .where(inArray(messages.recipientId, recipientIds))
          .orderBy(asc(messages.createdAt))
      : [];

  const msgIds = threadMessages.map((m) => m.id);
  const allReplyItems =
    msgIds.length > 0
      ? await db.select().from(replyItems).where(inArray(replyItems.messageId, msgIds))
      : [];

  const inbox = visibleRows.map((row) => ({
    ...row,
    items: items.filter((it) => it.requestId === row.requestId),
    messages: threadMessages
      .filter((m) => m.recipientId === row.recipientId)
      .map((m) => ({
        ...m,
        replyItems: allReplyItems.filter((ri) => ri.messageId === m.id),
      })),
  }));

  return NextResponse.json({
    ok: true,
    hasMerchant: true,
    memberRole: membership.memberRole,
    merchant,
    hours,
    documents: docs,
    channels,
    inbox,
  });
}
