import { NextRequest, NextResponse } from "next/server";
import { db, requestRecipients, merchants } from "@/db";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { verifyRecipientAccess } from "@/lib/services/access";
import { acknowledgeNotificationsForRecipient } from "@/lib/notifications";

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
  if (!access || access.viewerRole !== "merchant") {
    return NextResponse.json({ ok: false, message: "غير مصرح لك بالوصول لهذا الطلب" }, { status: 403 });
  }

  const now = new Date();
  if (access.recipientState === "pending") {
    await db
      .update(requestRecipients)
      .set({ state: "seen", seenAt: now })
      .where(eq(requestRecipients.id, access.recipientId));
  }

  await db
    .update(merchants)
    .set({ lastActiveAt: now })
    .where(eq(merchants.id, access.merchantId));

  // Cancel 3m / 7m escalations and mark step-0 notification acknowledged
  await acknowledgeNotificationsForRecipient(access.recipientId);

  return NextResponse.json({ ok: true, state: access.recipientState === "pending" ? "seen" : access.recipientState });
}
