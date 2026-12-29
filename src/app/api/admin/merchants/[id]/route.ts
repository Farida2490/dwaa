import { NextRequest, NextResponse } from "next/server";
import { db, merchants, merchantDocuments } from "@/db";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { isAdminAuthorized, recordAudit } from "@/lib/privacy";
import { sanitizeText } from "@/lib/arabic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!isAdminAuthorized(user) || !user) {
    return NextResponse.json({ ok: false, message: "مطلوب صلاحية مشرف + TOTP" }, { status: 403 });
  }

  const { id } = await context.params;
  const [merchant] = await db.select().from(merchants).where(eq(merchants.id, id)).limit(1);
  if (!merchant) {
    return NextResponse.json({ ok: false, message: "الصيدلية غير موجودة" }, { status: 404 });
  }

  let body: {
    action?: "add_check" | "verify" | "suspend";
    kind?: "pharmacy_license" | "syndicate_card" | "phone_call_check" | "field_visit_check";
    notes?: string;
    licenseNo?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const now = new Date();

  if (body.action === "add_check" && body.kind) {
    await db.insert(merchantDocuments).values({
      merchantId: merchant.id,
      kind: body.kind,
      licenseNo: body.licenseNo ? sanitizeText(body.licenseNo, 40) : null,
      notes: sanitizeText(body.notes ?? "تمت المراجعة والتوثيق", 200),
      reviewedBy: user.id,
      reviewedAt: now,
    });
    await recordAudit({
      actorId: user.id,
      action: "admin_merchant_check_added",
      entity: "merchant",
      entityId: merchant.id,
      metadata: { kind: body.kind },
    });
    return NextResponse.json({ ok: true });
  }

  if (body.action === "verify") {
    const docs = await db
      .select()
      .from(merchantDocuments)
      .where(eq(merchantDocuments.merchantId, merchant.id));
    const kinds = new Set(docs.map((d) => d.kind));
    const missing: string[] = [];
    if (!kinds.has("pharmacy_license")) missing.push("رخصة الصيدلية");
    if (!kinds.has("syndicate_card")) missing.push("كارنيه النقابة");
    if (!kinds.has("phone_call_check")) missing.push("مكالمة على التليفون المعلن");
    if (!kinds.has("field_visit_check")) missing.push("الزيارة الميدانية");

    if (missing.length > 0) {
      return NextResponse.json(
        {
          ok: false,
          message: `لا يمكن التفعيل بصورة الرخصة وحدها! ينقص: ${missing.join("، ")}`,
        },
        { status: 422 }
      );
    }

    const [updated] = await db
      .update(merchants)
      .set({ status: "verified", verifiedAt: now })
      .where(eq(merchants.id, merchant.id))
      .returning();

    await recordAudit({
      actorId: user.id,
      action: "admin_merchant_verified",
      entity: "merchant",
      entityId: merchant.id,
    });
    return NextResponse.json({ ok: true, merchant: updated });
  }

  if (body.action === "suspend") {
    const [updated] = await db
      .update(merchants)
      .set({ status: "suspended", acceptingRequests: false })
      .where(eq(merchants.id, merchant.id))
      .returning();

    await recordAudit({
      actorId: user.id,
      action: "admin_merchant_suspended",
      entity: "merchant",
      entityId: merchant.id,
    });
    return NextResponse.json({ ok: true, merchant: updated });
  }

  return NextResponse.json({ ok: false, message: "إجراء غير مدعوم" }, { status: 400 });
}
