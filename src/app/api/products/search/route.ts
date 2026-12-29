import { NextRequest, NextResponse } from "next/server";
import { db, products } from "@/db";
import { sql } from "drizzle-orm";
import { ensureSeeded } from "@/db/seed";
import { normalizeArabic } from "@/lib/arabic";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  await ensureSeeded();
  const q = req.nextUrl.searchParams.get("q") ?? "";
  const norm = normalizeArabic(q);

  if (!norm) {
    const popular = await db
      .select({
        id: products.id,
        tradeNameAr: products.tradeNameAr,
        tradeNameEn: products.tradeNameEn,
        activeIngredient: products.activeIngredient,
        form: products.form,
        strength: products.strength,
        isBlocked: products.isBlocked,
        needsRx: products.needsRx,
      })
      .from(products)
      .where(sql`${products.isBlocked} = false`)
      .limit(8);
    return NextResponse.json({ ok: true, items: popular });
  }

  const pattern = `%${norm}%`;
  const res = await db.execute(sql`
    SELECT DISTINCT ON (p.id)
      p.id,
      p.trade_name_ar AS "tradeNameAr",
      p.trade_name_en AS "tradeNameEn",
      p.active_ingredient AS "activeIngredient",
      p.form,
      p.strength,
      p.is_blocked AS "isBlocked",
      p.needs_rx AS "needsRx",
      GREATEST(
        similarity(normalize_arabic(p.trade_name_ar), ${norm}),
        similarity(lower(p.trade_name_en), ${norm}),
        similarity(lower(p.active_ingredient), ${norm}),
        COALESCE(similarity(pa.alias_normalized, ${norm}), 0)
      ) AS score
    FROM products p
    LEFT JOIN product_aliases pa ON pa.product_id = p.id
    WHERE
      normalize_arabic(p.trade_name_ar) LIKE ${pattern}
      OR lower(p.trade_name_en) LIKE ${pattern}
      OR lower(p.active_ingredient) LIKE ${pattern}
      OR pa.alias_normalized LIKE ${pattern}
      OR similarity(normalize_arabic(p.trade_name_ar), ${norm}) > 0.25
      OR similarity(pa.alias_normalized, ${norm}) > 0.25
    ORDER BY p.id, score DESC
    LIMIT 12
  `);

  return NextResponse.json({ ok: true, items: res.rows });
}
