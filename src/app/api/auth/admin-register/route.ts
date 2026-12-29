import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, profiles } from "@/db";
import { ensureSeeded } from "@/db/seed";
import { checkRateLimit, generateTotpSecret, hashPassword, setSessionCookie } from "@/lib/auth";
import { normalizeEgyptPhone, sanitizeText } from "@/lib/arabic";
import { recordAudit } from "@/lib/privacy";

const fail = (message: string, status: number) => NextResponse.json({ ok: false, message }, { status });
const digest = (s: string) => crypto.createHash("sha256").update(s).digest();

export async function POST(req: NextRequest) {
  await ensureSeeded();
  // حد عام للمحاولات (لا يعتمد على IP لأنه قابل للتزوير)
  if (!checkRateLimit("admin_register", 5, 10 * 60_000)) return fail("محاولات كثيرة. انتظر 10 دقائق.", 429);

  const setupCode = process.env.ADMIN_SETUP_CODE;
  if (!setupCode || setupCode.length < 12) return fail("تسجيل المشرفين مقفول", 403);

  const body = await req.json().catch(() => ({}));
  if (!crypto.timingSafeEqual(digest(String(body.setupCode ?? "")), digest(setupCode))) {
    return fail("كود الإدارة غير صحيح", 403);
  }

  const phoneE164 = normalizeEgyptPhone(String(body.phone ?? ""));
  const displayName = sanitizeText(String(body.displayName ?? ""), 60);
  const password = String(body.password ?? "");
  if (!phoneE164 || displayName.length < 2 || password.length < 10) {
    return fail("أدخل اسم ورقم صحيح وكلمة مرور 10 أحرف على الأقل", 400);
  }

  const [existing] = await db.select({ id: profiles.id }).from(profiles).where(eq(profiles.phoneE164, phoneE164)).limit(1);
  if (existing) return fail("الرقم مسجل بالفعل", 409);

  const totpSecret = generateTotpSecret();
  const [created] = await db
    .insert(profiles)
    .values({ phoneE164, displayName, passwordHash: hashPassword(password), role: "admin", totpSecret, totpEnabled: true })
    .returning({ id: profiles.id });

  await setSessionCookie({ uid: created.id, role: "admin", totpVerified: false });
  await recordAudit({ actorId: created.id, action: "admin_registered", entity: "profile", entityId: created.id });
  return NextResponse.json({ ok: true, totpSecret });
}
