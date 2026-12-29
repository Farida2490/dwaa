import { NextRequest, NextResponse } from "next/server";
import { db, profiles, authNonces, consents } from "@/db";
import { and, desc, eq, isNull } from "drizzle-orm";
import { ensureSeeded, SEED_IDS } from "@/db/seed";
import {
  checkRateLimit,
  hashOtp,
  hashPassword,
  setSessionCookie,
} from "@/lib/auth";
import { normalizeEgyptPhone, sanitizeText } from "@/lib/arabic";
import { isFeatureEnabled, recordAudit } from "@/lib/privacy";

export async function POST(req: NextRequest) {
  await ensureSeeded();
  const ip = req.headers.get("x-forwarded-for") ?? "local";
  if (!checkRateLimit(`register:${ip}`, 10, 60_000)) {
    return NextResponse.json(
      { ok: false, message: "محاولات تسجيل كثيرة. انتظر دقيقة." },
      { status: 429 }
    );
  }

  let body: {
    phone?: string;
    displayName?: string;
    password?: string;
    areaId?: string;
    nonce?: string;
    otpCode?: string;
    acceptConsent?: boolean;
    turnstileToken?: string;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  // Optional Cloudflare Turnstile verification if secret is configured
  if (process.env.TURNSTILE_SECRET_KEY) {
    if (!body.turnstileToken) {
      return NextResponse.json(
        { ok: false, message: "يرجى إتمام التحقق الأمني أولاً" },
        { status: 400 }
      );
    }
    const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        secret: process.env.TURNSTILE_SECRET_KEY,
        response: body.turnstileToken,
      }),
    });
    const verifyData = (await verifyRes.json()) as { success?: boolean };
    if (!verifyData.success) {
      return NextResponse.json({ ok: false, message: "فشل التحقق الأمني" }, { status: 400 });
    }
  }

  const phoneE164 = normalizeEgyptPhone(body.phone ?? "");
  if (!phoneE164) {
    return NextResponse.json(
      { ok: false, message: "أدخل رقم موبايل مصري صحيح (مثال: 01012345678)" },
      { status: 400 }
    );
  }

  const displayName = sanitizeText(body.displayName ?? "", 60);
  if (displayName.length < 2) {
    return NextResponse.json({ ok: false, message: "أدخل الاسم (حرفين على الأقل)" }, { status: 400 });
  }

  if (!body.password || body.password.length < 8) {
    return NextResponse.json(
      { ok: false, message: "كلمة المرور يجب أن تكون 8 أحرف على الأقل" },
      { status: 400 }
    );
  }

  const [existing] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.phoneE164, phoneE164))
    .limit(1);

  if (existing) {
    return NextResponse.json(
      { ok: false, message: "رقم الموبايل مسجل بالفعل. قم بتسجيل الدخول." },
      { status: 409 }
    );
  }

  // Check WhatsApp OTP ONLY if WhatsApp Cloud API is enabled and nonce+code supplied
  let phoneVerified = false;
  const waEnabled = await isFeatureEnabled("whatsapp_cloud_api");
  if (waEnabled && body.nonce && body.otpCode) {
    const [nonceRow] = await db
      .select()
      .from(authNonces)
      .where(
        and(
          eq(authNonces.nonce, body.nonce),
          eq(authNonces.phoneE164, phoneE164),
          isNull(authNonces.consumedAt)
        )
      )
      .orderBy(desc(authNonces.createdAt))
      .limit(1);

    if (!nonceRow || nonceRow.expiresAt.getTime() < Date.now()) {
      return NextResponse.json(
        { ok: false, message: "انتهت صلاحية رمز التحقق (5 دقائق)" },
        { status: 400 }
      );
    }
    if (nonceRow.attempts >= nonceRow.maxAttempts) {
      return NextResponse.json(
        { ok: false, message: "تجاوزت الحد الأقصى لمحاولات الرمز (5 محاولات)" },
        { status: 429 }
      );
    }

    if (hashOtp(body.otpCode.trim()) !== nonceRow.otpCodeHash) {
      await db
        .update(authNonces)
        .set({ attempts: nonceRow.attempts + 1 })
        .where(eq(authNonces.id, nonceRow.id));
      return NextResponse.json({ ok: false, message: "رمز التحقق غير صحيح" }, { status: 400 });
    }

    await db
      .update(authNonces)
      .set({ consumedAt: new Date() })
      .where(eq(authNonces.id, nonceRow.id));
    phoneVerified = true;
  }

  // SECURITY: Role is ALWAYS forced to 'patient' on public registration
  const [created] = await db
    .insert(profiles)
    .values({
      phoneE164,
      displayName,
      passwordHash: hashPassword(body.password),
      role: "patient",
      areaId: body.areaId || SEED_IDS.areaMoharamBek,
      phoneVerified,
    })
    .returning();

  if (body.acceptConsent) {
    await db.insert(consents).values({
      userId: created.id,
      purpose: "health_data_inquiry",
      version: "v1.0-eg-pdpl-151-2020",
    });
  }

  await setSessionCookie({
    uid: created.id,
    role: "patient",
    totpVerified: false,
  });

  await recordAudit({
    actorId: created.id,
    action: "user_registered",
    entity: "profile",
    entityId: created.id,
    metadata: { phoneVerified, pilotManualMode: !waEnabled },
  });

  return NextResponse.json({
    ok: true,
    user: {
      id: created.id,
      phoneE164: created.phoneE164,
      displayName: created.displayName,
      role: created.role,
      phoneVerified: created.phoneVerified,
    },
  });
}
