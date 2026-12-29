import { NextRequest, NextResponse } from "next/server";
import {
  db,
  merchants,
  merchantMembers,
  merchantDocuments,
  merchantHours,
  profiles,
} from "@/db";
import { eq } from "drizzle-orm";
import { getSessionUser, setSessionCookie } from "@/lib/auth";
import { sanitizeText } from "@/lib/arabic";
import { SEED_IDS } from "@/db/seed";
import { recordAudit } from "@/lib/privacy";

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول أولاً" }, { status: 401 });
  }

  let body: {
    nameAr?: string;
    addressAr?: string;
    phone?: string;
    areaId?: string;
    licenseNo?: string;
    syndicateCardNo?: string;
    is24h?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const nameAr = sanitizeText(body.nameAr ?? "", 80);
  const addressAr = sanitizeText(body.addressAr ?? "", 160);
  const phone = sanitizeText(body.phone ?? "", 20);
  const licenseNo = sanitizeText(body.licenseNo ?? "", 40);
  const syndicateCardNo = sanitizeText(body.syndicateCardNo ?? "", 40);

  if (nameAr.length < 3 || addressAr.length < 5 || phone.length < 8 || !licenseNo || !syndicateCardNo) {
    return NextResponse.json(
      {
        ok: false,
        message: "يرجى إدخال اسم الصيدلية، العنوان، رقم التليفون المعلن، رقم الرخصة، ورقم كارنيه النقابة.",
      },
      { status: 400 }
    );
  }

  const [existingMembership] = await db
    .select()
    .from(merchantMembers)
    .where(eq(merchantMembers.userId, user.id))
    .limit(1);

  if (existingMembership) {
    return NextResponse.json(
      { ok: false, message: "حسابك مرتبط بصيدلية بالفعل" },
      { status: 409 }
    );
  }

  const created = await db.transaction(async (tx) => {
    // SECURITY: Status is ALWAYS 'pending'. Uploaded license alone NEVER verifies a pharmacy.
    const [m] = await tx
      .insert(merchants)
      .values({
        type: "pharmacy",
        areaId: body.areaId || user.areaId || SEED_IDS.areaMoharamBek,
        nameAr,
        addressAr,
        phone,
        status: "pending",
        acceptingRequests: true,
      })
      .returning();

    await tx.insert(merchantMembers).values({
      merchantId: m.id,
      userId: user.id,
      role: "owner",
    });

    await tx.insert(merchantDocuments).values([
      {
        merchantId: m.id,
        kind: "pharmacy_license",
        licenseNo,
        notes: "مقدم عند التسجيل — في انتظار المراجعة",
      },
      {
        merchantId: m.id,
        kind: "syndicate_card",
        licenseNo: syndicateCardNo,
        notes: "كارنيه نقابة المدير المسؤول — في انتظار المراجعة",
      },
    ]);

    const days = [0, 1, 2, 3, 4, 5, 6];
    await tx.insert(merchantHours).values(
      days.map((d) => ({
        merchantId: m.id,
        weekday: d,
        opensAt: body.is24h ? "00:00" : "09:00",
        closesAt: body.is24h ? "23:59" : "23:00",
        is24h: Boolean(body.is24h),
        isClosed: false,
      }))
    );

    if (user.role === "patient") {
      await tx.update(profiles).set({ role: "merchant" }).where(eq(profiles.id, user.id));
    }

    return m;
  });

  if (user.role === "patient") {
    await setSessionCookie({ uid: user.id, role: "merchant", totpVerified: false });
  }

  await recordAudit({
    actorId: user.id,
    action: "merchant_onboarding_submitted",
    entity: "merchant",
    entityId: created.id,
    metadata: { status: "pending" },
  });

  return NextResponse.json(
    {
      ok: true,
      merchant: created,
      message:
        "تم تسجيل الصيدلية بحالة (قيد المراجعة). سيتم التفعيل بعد مكالمة التأكيد والزيارة الميدانية من فريق الإدارة.",
    },
    { status: 201 }
  );
}
