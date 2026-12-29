import { NextRequest, NextResponse } from "next/server";
import {
  db,
  requests,
  requestItems,
  requestRecipients,
  merchants,
  messages,
  replyItems,
} from "@/db";
import { and, asc, eq, inArray } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { closeRequestForPatient, expireStaleRequests } from "@/lib/services/requests";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  await expireStaleRequests();
  const { id } = await context.params;

  // STRICT ISOLATION: Patient can ONLY view requests where requests.userId === user.id
  const [reqRow] = await db
    .select()
    .from(requests)
    .where(and(eq(requests.id, id), eq(requests.userId, user.id)))
    .limit(1);

  if (!reqRow) {
    return NextResponse.json({ ok: false, message: "الطلب غير موجود" }, { status: 404 });
  }

  const items = await db
    .select()
    .from(requestItems)
    .where(eq(requestItems.requestId, reqRow.id));

  const recips = await db
    .select({
      recipientId: requestRecipients.id,
      merchantId: requestRecipients.merchantId,
      state: requestRecipients.state,
      notifiedAt: requestRecipients.notifiedAt,
      seenAt: requestRecipients.seenAt,
      repliedAt: requestRecipients.repliedAt,
      phoneSharedAt: requestRecipients.phoneSharedAt,
      merchantName: merchants.nameAr,
      merchantAddress: merchants.addressAr,
      merchantPhone: merchants.phone,
    })
    .from(requestRecipients)
    .innerJoin(merchants, eq(merchants.id, requestRecipients.merchantId))
    .where(eq(requestRecipients.requestId, reqRow.id));

  const recipIds = recips.map((r) => r.recipientId);
  const allMessages =
    recipIds.length > 0
      ? await db
          .select()
          .from(messages)
          .where(inArray(messages.recipientId, recipIds))
          .orderBy(asc(messages.createdAt))
      : [];

  const msgIds = allMessages.map((m) => m.id);
  const allReplyItems =
    msgIds.length > 0
      ? await db
          .select()
          .from(replyItems)
          .where(inArray(replyItems.messageId, msgIds))
      : [];

  // Build isolated threads; hide pharmacy phone/address details until pharmacy actually replies or is selected,
  // and NEVER show pending pharmacies as a public ranking/directory!
  const threads = recips.map((rc) => {
    const hasReplied = rc.state === "replied" || allMessages.some((m) => m.recipientId === rc.recipientId && m.senderRole === "merchant");
    const msgs = allMessages
      .filter((m) => m.recipientId === rc.recipientId)
      .map((m) => ({
        ...m,
        replyItems: allReplyItems.filter((ri) => ri.messageId === m.id),
      }));

    return {
      recipientId: rc.recipientId,
      state: rc.state,
      seenAt: rc.seenAt,
      repliedAt: rc.repliedAt,
      phoneSharedAt: rc.phoneSharedAt,
      // Only reveal pharmacy name/address/phone after pharmacy replies (privacy rule: don't expose non-replying pharmacies!)
      merchantName: hasReplied ? rc.merchantName : "صيدلية في محرم بك (في انتظار الرد)",
      merchantAddress: hasReplied ? rc.merchantAddress : null,
      merchantPhone: hasReplied ? rc.merchantPhone : null,
      messages: msgs,
    };
  });

  return NextResponse.json({
    ok: true,
    request: reqRow,
    items,
    threads,
  });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  const { id } = await context.params;
  let body: {
    action?: "fulfill" | "cancel" | "survey_outcome";
    fulfilledRecipientId?: string;
    outcomeFound?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  if (body.action === "survey_outcome") {
    const [updated] = await db
      .update(requests)
      .set({ outcomeFound: Boolean(body.outcomeFound) })
      .where(and(eq(requests.id, id), eq(requests.userId, user.id)))
      .returning({ id: requests.id, outcomeFound: requests.outcomeFound });

    if (!updated) {
      return NextResponse.json({ ok: false, message: "الطلب غير موجود" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, outcomeFound: updated.outcomeFound });
  }

  if (body.action === "fulfill" || body.action === "cancel") {
    const res = await closeRequestForPatient({
      requestId: id,
      userId: user.id,
      action: body.action,
      fulfilledRecipientId: body.fulfilledRecipientId,
    });
    if (!res.ok) {
      return NextResponse.json(res, { status: 404 });
    }
    return NextResponse.json(res);
  }

  return NextResponse.json({ ok: false, message: "إجراء غير معروف" }, { status: 400 });
}
