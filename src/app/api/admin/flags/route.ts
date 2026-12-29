import { NextRequest, NextResponse } from "next/server";
import { db, featureFlags } from "@/db";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { isAdminAuthorized, recordAudit } from "@/lib/privacy";

export async function PATCH(req: NextRequest) {
  const user = await getSessionUser();
  if (!isAdminAuthorized(user) || !user) {
    return NextResponse.json({ ok: false, message: "مطلوب صلاحية مشرف + TOTP" }, { status: 403 });
  }

  let body: { key?: string; enabled?: boolean; confirmLegalOrBudget?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  if (!body.key) {
    return NextResponse.json({ ok: false, message: "مفتاح الإعداد مطلوب" }, { status: 400 });
  }

  if (
    body.enabled &&
    ["prices_enabled", "whatsapp_cloud_api", "rx_image_upload"].includes(body.key) &&
    !body.confirmLegalOrBudget
  ) {
    return NextResponse.json(
      {
        ok: false,
        message: "تفعيل هذا الإعداد يتطلب تأكيد الموافقة القانونية / الميزانية صراحةً",
      },
      { status: 422 }
    );
  }

  const [updated] = await db
    .update(featureFlags)
    .set({ enabled: Boolean(body.enabled), updatedAt: new Date() })
    .where(eq(featureFlags.key, body.key))
    .returning();

  if (!updated) {
    return NextResponse.json({ ok: false, message: "الإعداد غير موجود" }, { status: 404 });
  }

  await recordAudit({
    actorId: user.id,
    action: "admin_feature_flag_updated",
    entity: "feature_flag",
    entityId: body.key,
    metadata: { enabled: updated.enabled },
  });

  return NextResponse.json({ ok: true, flag: updated });
}
