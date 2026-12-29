import { NextRequest, NextResponse } from "next/server";
import { db, merchants, merchantMembers, merchantHours } from "@/db";
import { and, eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { recordAudit } from "@/lib/privacy";

export async function PATCH(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  const [membership] = await db
    .select()
    .from(merchantMembers)
    .where(eq(merchantMembers.userId, user.id))
    .limit(1);

  if (!membership) {
    return NextResponse.json({ ok: false, message: "لا توجد صيدلية مرتبطة بحسابك" }, { status: 403 });
  }

  let body: {
    action?: "toggle_accepting" | "busy_30m" | "clear_busy" | "update_hours";
    acceptingRequests?: boolean;
    hours?: Array<{
      weekday: number;
      opensAt: string;
      closesAt: string;
      is24h: boolean;
      isClosed: boolean;
    }>;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const now = new Date();
  if (body.action === "toggle_accepting") {
    const [updated] = await db
      .update(merchants)
      .set({
        acceptingRequests: Boolean(body.acceptingRequests),
        lastActiveAt: now,
      })
      .where(eq(merchants.id, membership.merchantId))
      .returning();

    await recordAudit({
      actorId: user.id,
      action: "merchant_toggle_accepting",
      entity: "merchant",
      entityId: membership.merchantId,
      metadata: { acceptingRequests: updated.acceptingRequests },
    });
    return NextResponse.json({ ok: true, merchant: updated });
  }

  if (body.action === "busy_30m") {
    const busyUntil = new Date(now.getTime() + 30 * 60 * 1000);
    const [updated] = await db
      .update(merchants)
      .set({ busyUntil, lastActiveAt: now })
      .where(eq(merchants.id, membership.merchantId))
      .returning();
    return NextResponse.json({ ok: true, merchant: updated });
  }

  if (body.action === "clear_busy") {
    const [updated] = await db
      .update(merchants)
      .set({ busyUntil: null, lastActiveAt: now })
      .where(eq(merchants.id, membership.merchantId))
      .returning();
    return NextResponse.json({ ok: true, merchant: updated });
  }

  if (body.action === "update_hours" && Array.isArray(body.hours)) {
    for (const h of body.hours) {
      if (h.weekday < 0 || h.weekday > 6) continue;
      await db
        .update(merchantHours)
        .set({
          opensAt: h.opensAt,
          closesAt: h.closesAt,
          is24h: Boolean(h.is24h),
          isClosed: Boolean(h.isClosed),
        })
        .where(
          and(
            eq(merchantHours.merchantId, membership.merchantId),
            eq(merchantHours.weekday, h.weekday)
          )
        );
    }
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ ok: false, message: "إجراء غير مدعوم" }, { status: 400 });
}
