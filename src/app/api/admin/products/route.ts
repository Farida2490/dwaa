import { NextRequest, NextResponse } from "next/server";
import { db, products, productAliases } from "@/db";
import { eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { isAdminAuthorized, recordAudit } from "@/lib/privacy";
import { normalizeArabic, sanitizeText } from "@/lib/arabic";

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!isAdminAuthorized(user) || !user) {
    return NextResponse.json({ ok: false, message: "مطلوب صلاحية مشرف + TOTP" }, { status: 403 });
  }

  let body: {
    action?: "toggle_block" | "add_blocked";
    productId?: string;
    isBlocked?: boolean;
    tradeNameAr?: string;
    tradeNameEn?: string;
    activeIngredient?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  if (body.action === "toggle_block" && body.productId) {
    const [updated] = await db
      .update(products)
      .set({ isBlocked: Boolean(body.isBlocked) })
      .where(eq(products.id, body.productId))
      .returning();

    await recordAudit({
      actorId: user.id,
      action: "admin_product_blocklist_toggled",
      entity: "product",
      entityId: body.productId,
      metadata: { isBlocked: updated.isBlocked },
    });
    return NextResponse.json({ ok: true, product: updated });
  }

  if (body.action === "add_blocked") {
    const tradeNameAr = sanitizeText(body.tradeNameAr ?? "", 100);
    const tradeNameEn = sanitizeText(body.tradeNameEn ?? tradeNameAr, 100);
    const activeIngredient = sanitizeText(body.activeIngredient ?? tradeNameEn, 100);
    if (!tradeNameAr) {
      return NextResponse.json({ ok: false, message: "أدخل اسم الصنف" }, { status: 400 });
    }
    const [created] = await db
      .insert(products)
      .values({
        tradeNameAr,
        tradeNameEn,
        activeIngredient,
        form: "جدول / مراقب",
        strength: "",
        isBlocked: true,
        needsRx: true,
      })
      .returning();

    await db.insert(productAliases).values([
      { productId: created.id, aliasNormalized: normalizeArabic(tradeNameAr) },
      { productId: created.id, aliasNormalized: normalizeArabic(tradeNameEn) },
    ]);

    await recordAudit({
      actorId: user.id,
      action: "admin_product_blocklist_added",
      entity: "product",
      entityId: created.id,
    });
    return NextResponse.json({ ok: true, product: created }, { status: 201 });
  }

  return NextResponse.json({ ok: false, message: "إجراء غير مدعوم" }, { status: 400 });
}
