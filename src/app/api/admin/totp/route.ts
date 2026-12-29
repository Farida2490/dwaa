import { NextRequest, NextResponse } from "next/server";
import { db, profiles } from "@/db";
import { eq } from "drizzle-orm";
import {
  checkRateLimit,
  getSessionUser,
  setSessionCookie,
  verifyTotpCode,
  generateTotpSecret,
} from "@/lib/auth";
import { recordAudit } from "@/lib/privacy";

export async function GET() {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ ok: false, message: "غير مصرح" }, { status: 403 });
  }

  const [row] = await db
    .select({ totpSecret: profiles.totpSecret, totpEnabled: profiles.totpEnabled })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1);

  return NextResponse.json({
    ok: true,
    totpEnabled: row?.totpEnabled ?? false,
    totpVerified: user.totpVerified,
  });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ ok: false, message: "غير مصرح" }, { status: 403 });
  }

  if (!checkRateLimit(`totp:${user.id}`, 5, 5 * 60_000)) {
    return NextResponse.json({ ok: false, message: "محاولات كثيرة. انتظر 5 دقائق." }, { status: 429 });
  }

  let body: { code?: string; action?: "verify" | "rotate_secret" };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const [row] = await db
    .select({ totpSecret: profiles.totpSecret, totpEnabled: profiles.totpEnabled })
    .from(profiles)
    .where(eq(profiles.id, user.id))
    .limit(1);

  if (body.action === "rotate_secret" && user.totpVerified) {
    const newSecret = generateTotpSecret();
    await db
      .update(profiles)
      .set({ totpSecret: newSecret, totpEnabled: true })
      .where(eq(profiles.id, user.id));
    await recordAudit({
      actorId: user.id,
      action: "admin_totp_rotated",
      entity: "profile",
      entityId: user.id,
    });
    return NextResponse.json({ ok: true, secret: newSecret });
  }

  if (!row?.totpSecret || !body.code) {
    return NextResponse.json({ ok: false, message: "أدخل رمز TOTP المكون من 6 أرقام" }, { status: 400 });
  }

  if (!verifyTotpCode(row.totpSecret, body.code)) {
    await recordAudit({
      actorId: user.id,
      action: "admin_totp_failed",
      entity: "profile",
      entityId: user.id,
    });
    return NextResponse.json({ ok: false, message: "رمز التحقق الثنائي غير صحيح" }, { status: 401 });
  }

  await setSessionCookie({
    uid: user.id,
    role: "admin",
    totpVerified: true,
  });

  await recordAudit({
    actorId: user.id,
    action: "admin_totp_verified",
    entity: "profile",
    entityId: user.id,
  });

  return NextResponse.json({ ok: true, totpVerified: true });
}
