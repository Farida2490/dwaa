import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db, requestRecipients, messages } from "@/db";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { verifyRecipientAccess } from "@/lib/services/access";
import { recordAudit } from "@/lib/privacy";

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  const { id } = await context.params;
  const access = await verifyRecipientAccess(id, user.id);
  if (!access || access.viewerRole !== "patient") {
    return NextResponse.json({ ok: false, message: "فقط صاحب الطلب يمكنه مشاركة رقمه" }, { status: 403 });
  }

  if (access.phoneSharedAt) {
    return NextResponse.json({ ok: true, phoneSharedAt: access.phoneSharedAt });
  }

  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(requestRecipients)
      .set({ phoneSharedAt: now })
      .where(eq(requestRecipients.id, access.recipientId));

    await tx.insert(messages).values({
      recipientId: access.recipientId,
      senderRole: "patient",
      kind: "phone_share",
      body: `قام المريض بمشاركة رقم هاتفه مع هذه الصيدلية فقط: ${user.phoneE164}`,
      clientUuid: crypto.randomUUID(),
    });
  });

  await recordAudit({
    actorId: user.id,
    action: "patient_shared_phone",
    entity: "request_recipient",
    entityId: access.recipientId,
    metadata: { merchantId: access.merchantId },
  });

  return NextResponse.json({ ok: true, phoneSharedAt: now });
}
