import { NextRequest, NextResponse } from "next/server";
import { db, consents } from "@/db";
import { and, eq, isNull } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { recordAudit } from "@/lib/privacy";

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  let body: { grant?: boolean };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  if (body.grant === false) {
    await db
      .update(consents)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(consents.userId, user.id),
          eq(consents.purpose, "health_data_inquiry"),
          isNull(consents.revokedAt)
        )
      );
    await recordAudit({
      actorId: user.id,
      action: "consent_revoked",
      entity: "consent",
      entityId: user.id,
    });
    return NextResponse.json({ ok: true, hasConsent: false });
  }

  const [existing] = await db
    .select({ id: consents.id })
    .from(consents)
    .where(
      and(
        eq(consents.userId, user.id),
        eq(consents.purpose, "health_data_inquiry"),
        isNull(consents.revokedAt)
      )
    )
    .limit(1);

  if (!existing) {
    await db.insert(consents).values({
      userId: user.id,
      purpose: "health_data_inquiry",
      version: "v1.0-eg-pdpl-151-2020",
    });
    await recordAudit({
      actorId: user.id,
      action: "consent_granted",
      entity: "consent",
      entityId: user.id,
      metadata: { version: "v1.0-eg-pdpl-151-2020" },
    });
  }

  return NextResponse.json({ ok: true, hasConsent: true });
}
