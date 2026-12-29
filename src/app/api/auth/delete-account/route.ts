import { NextResponse } from "next/server";
import { db, profiles } from "@/db";
import { eq } from "drizzle-orm";
import { clearSessionCookie, getSessionUser } from "@/lib/auth";
import { recordAudit } from "@/lib/privacy";

export async function DELETE() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  if (user.role === "admin") {
    return NextResponse.json(
      { ok: false, message: "لا يمكن حذف حساب المشرف العام من الواجهة" },
      { status: 403 }
    );
  }

  await recordAudit({
    actorId: user.id,
    action: "account_deleted_pdpl_151",
    entity: "profile",
    entityId: user.id,
  });

  // Cascades requests, request_items, request_recipients, messages, consents, push_subscriptions
  await db.delete(profiles).where(eq(profiles.id, user.id));
  await clearSessionCookie();

  return NextResponse.json({
    ok: true,
    message: "تم حذف حسابك وجميع بياناتك الصحية من المنصة نهائياً وفقاً لقانون 151/2020.",
  });
}
