import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db, authNonces } from "@/db";
import { checkRateLimit, hashOtp } from "@/lib/auth";
import { normalizeEgyptPhone } from "@/lib/arabic";
import { isFeatureEnabled } from "@/lib/privacy";

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  if (!checkRateLimit(`wa_nonce:${ip}`, 8, 60_000)) {
    return NextResponse.json({ ok: false, message: "محاولات كثيرة. انتظر دقيقة." }, { status: 429 });
  }

  let body: { phone?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const phoneE164 = normalizeEgyptPhone(body.phone ?? "");
  if (!phoneE164) {
    return NextResponse.json({ ok: false, message: "رقم موبايل مصري غير صحيح" }, { status: 400 });
  }

  const nonce = crypto.randomBytes(8).toString("hex");
  const otp = String(crypto.randomInt(100000, 999999));
  const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes

  await db.insert(authNonces).values({
    phoneE164,
    nonce,
    otpCodeHash: hashOtp(otp),
    attempts: 0,
    maxAttempts: 5,
    expiresAt,
  });

  const waEnabled = await isFeatureEnabled("whatsapp_cloud_api");
  const platformWa = process.env.PLATFORM_WHATSAPP_NUMBER ?? "201000000000";
  const waUrl = `https://wa.me/${platformWa}?text=${encodeURIComponent(
    `تأكيد حساب دوا قريب — رمز الطلب: ${nonce}`
  )}`;

  // SECURITY: Never return the raw OTP code in JSON (no test OTP leak in production!)
  return NextResponse.json({
    ok: true,
    nonce,
    expiresInSeconds: 300,
    maxAttempts: 5,
    whatsappCloudApiEnabled: waEnabled,
    waUrl,
    notice: waEnabled
      ? "افتح واتساب وأرسل الرسالة الجاهزة لاستلام كود الـ 6 أرقام."
      : "قناة واتساب الآلية مقفولة في البايلوت المجاني لتوفير التكلفة. يمكنك إكمال التسجيل الآن وسيتم تمييز الحساب كـ (غير موثق هاتفياً) لحين التوثيق اليدوي.",
  });
}
