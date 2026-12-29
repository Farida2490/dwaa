import { NextRequest, NextResponse } from "next/server";
import { db, reports } from "@/db";
import { getSessionUser } from "@/lib/auth";
import { verifyRecipientAccess } from "@/lib/services/access";
import { sanitizeText } from "@/lib/arabic";
import { recordAudit } from "@/lib/privacy";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  const { id } = await context.params;
  const access = await verifyRecipientAccess(id, user.id);
  if (!access) {
    return NextResponse.json({ ok: false, message: "غير مصرح" }, { status: 403 });
  }

  let body: { reason?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const reason = sanitizeText(body.reason ?? "", 300);
  if (reason.length < 4) {
    return NextResponse.json({ ok: false, message: "اكتب سبب البلاغ" }, { status: 400 });
  }

  const [created] = await db
    .insert(reports)
    .values({
      reporterId: user.id,
      recipientId: access.recipientId,
      reason,
      status: "open",
    })
    .returning();

  await recordAudit({
    actorId: user.id,
    action: "report_created",
    entity: "report",
    entityId: created.id,
  });

  return NextResponse.json({ ok: true, reportId: created.id }, { status: 201 });
}
