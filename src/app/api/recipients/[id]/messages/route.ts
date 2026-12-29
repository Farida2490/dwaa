import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db, messages } from "@/db";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { verifyRecipientAccess } from "@/lib/services/access";
import { sanitizeText } from "@/lib/arabic";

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
  if (!access) {
    return NextResponse.json({ ok: false, message: "غير مصرح لك بإرسال رسالة في هذه المحادثة" }, { status: 403 });
  }

  if (["fulfilled", "cancelled", "expired"].includes(access.requestStatus) || access.recipientState === "closed") {
    return NextResponse.json({ ok: false, message: "المحادثة مغلقة لأن الطلب انتهى" }, { status: 409 });
  }

  let body: { body?: string; clientUuid?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const cleanBody = sanitizeText(body.body ?? "", 400);
  if (!cleanBody) {
    return NextResponse.json({ ok: false, message: "اكتب نص الرسالة أولاً" }, { status: 400 });
  }

  const clientUuid =
    body.clientUuid && /^[0-9a-f-]{36}$/i.test(body.clientUuid)
      ? body.clientUuid
      : crypto.randomUUID();

  // Idempotency check
  const [existing] = await db
    .select()
    .from(messages)
    .where(eq(messages.clientUuid, clientUuid))
    .limit(1);

  if (existing) {
    return NextResponse.json({ ok: true, message: existing });
  }

  const [created] = await db
    .insert(messages)
    .values({
      recipientId: access.recipientId,
      senderRole: access.viewerRole,
      kind: "text",
      body: cleanBody,
      clientUuid,
    })
    .returning();

  return NextResponse.json({ ok: true, message: created }, { status: 201 });
}
