import { NextRequest, NextResponse } from "next/server";
import { db, profiles } from "@/db";
import { eq } from "drizzle-orm";
import { ensureSeeded } from "@/db/seed";
import {
  checkRateLimit,
  setSessionCookie,
  verifyPassword,
  verifyTotpCode,
} from "@/lib/auth";
import { normalizeEgyptPhone } from "@/lib/arabic";
import { recordAudit } from "@/lib/privacy";

export async function POST(req: NextRequest) {
  await ensureSeeded();
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  if (!checkRateLimit(`login:${ip}`, 20, 60_000)) {
    return NextResponse.json(
      { ok: false, message: "محاولات تسجيل دخول كثيرة. انتظر دقيقة." },
      { status: 429 }
    );
  }

  let body: { phone?: string; password?: string; totpCode?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const phoneE164 = normalizeEgyptPhone(body.phone ?? "");
  if (!phoneE164 || !body.password) {
    return NextResponse.json(
      { ok: false, message: "أدخل رقم موبايل مصري صحيح وكلمة المرور" },
      { status: 400 }
    );
  }

  const [user] = await db
    .select()
    .from(profiles)
    .where(eq(profiles.phoneE164, phoneE164))
    .limit(1);

  if (!user || !verifyPassword(body.password, user.passwordHash)) {
    return NextResponse.json(
      { ok: false, message: "رقم الموبايل أو كلمة المرور غير صحيحة" },
      { status: 401 }
    );
  }

  if (user.blockedAt) {
    return NextResponse.json({ ok: false, message: "هذا الحساب موقوف" }, { status: 403 });
  }

  let totpVerified = false;
  if (user.role === "admin" && user.totpEnabled && user.totpSecret) {
    if (body.totpCode) {
      if (!verifyTotpCode(user.totpSecret, body.totpCode)) {
        return NextResponse.json(
          { ok: false, code: "INVALID_TOTP", message: "رمز التحقق الثنائي (TOTP) غير صحيح" },
          { status: 401 }
        );
      }
      totpVerified = true;
    }
  }

  await setSessionCookie({
    uid: user.id,
    role: user.role as "patient" | "merchant" | "admin",
    totpVerified,
  });

  await recordAudit({
    actorId: user.id,
    action: "user_login",
    entity: "profile",
    entityId: user.id,
    metadata: { role: user.role, totpVerified },
  });

  return NextResponse.json({
    ok: true,
    user: {
      id: user.id,
      phoneE164: user.phoneE164,
      displayName: user.displayName,
      role: user.role,
      phoneVerified: user.phoneVerified,
      totpEnabled: user.totpEnabled,
      totpVerified,
    },
  });
}
