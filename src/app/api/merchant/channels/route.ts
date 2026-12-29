import { NextRequest, NextResponse } from "next/server";
import { db, merchantChannels, merchantMembers, pushSubscriptions } from "@/db";
import { and, eq } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { sanitizeText } from "@/lib/arabic";

export async function POST(req: NextRequest) {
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
    return NextResponse.json({ ok: false, message: "غير مصرح" }, { status: 403 });
  }

  let body: {
    action?: "save_telegram" | "save_web_push" | "test_notification";
    chatId?: string;
    subscription?: { endpoint: string; keys?: { p256dh?: string; auth?: string } };
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const now = new Date();

  if (body.action === "save_telegram") {
    const chatId = sanitizeText(body.chatId ?? "", 64);
    if (!chatId) {
      return NextResponse.json({ ok: false, message: "أدخل Chat ID صحيح" }, { status: 400 });
    }
    await db
      .insert(merchantChannels)
      .values({
        merchantId: membership.merchantId,
        channel: "telegram",
        address: chatId,
        optedInAt: now,
        verifiedAt: now,
      })
      .onConflictDoUpdate({
        target: [merchantChannels.merchantId, merchantChannels.channel],
        set: { address: chatId, verifiedAt: now },
      });
    return NextResponse.json({ ok: true, message: "تم ربط تنبيهات Telegram بنجاح" });
  }

  if (body.action === "save_web_push" && body.subscription?.endpoint) {
    const endpoint = body.subscription.endpoint;
    const p256dh = body.subscription.keys?.p256dh ?? "browser-local";
    const auth = body.subscription.keys?.auth ?? "browser-local";

    await db
      .insert(pushSubscriptions)
      .values({
        userId: user.id,
        endpoint,
        p256dh,
        auth,
        deviceLabel: "Android / Web Browser",
        lastOkAt: now,
      })
      .onConflictDoUpdate({
        target: [pushSubscriptions.endpoint],
        set: { lastOkAt: now },
      });

    await db
      .insert(merchantChannels)
      .values({
        merchantId: membership.merchantId,
        channel: "web_push",
        address: endpoint.slice(0, 120),
        optedInAt: now,
        verifiedAt: now,
      })
      .onConflictDoUpdate({
        target: [merchantChannels.merchantId, merchantChannels.channel],
        set: { address: endpoint.slice(0, 120), verifiedAt: now },
      });

    return NextResponse.json({ ok: true, message: "تم حفظ اشتراك إشعارات المتصفح" });
  }

  if (body.action === "test_notification") {
    const [tg] = await db
      .select()
      .from(merchantChannels)
      .where(
        and(
          eq(merchantChannels.merchantId, membership.merchantId),
          eq(merchantChannels.channel, "telegram")
        )
      )
      .limit(1);

    let telegramStatus = "not_linked";
    if (tg && process.env.TELEGRAM_BOT_TOKEN) {
      const res = await fetch(
        `https://api.telegram.org/bot${process.env.TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: tg.address,
            text: "اختبار إشعار دوا قريب: القناة متصلة وتعمل بنجاح (بدون أي بيانات طبية).",
          }),
        }
      );
      telegramStatus = res.ok ? "sent" : "failed";
    } else if (tg) {
      telegramStatus = "token_missing_in_env";
    }

    return NextResponse.json({
      ok: true,
      inAppTest: "ok",
      telegramStatus,
      message:
        telegramStatus === "sent"
          ? "تم إرسال إشعار تجريبي للتليجرام + تنبيه صوتي بالمتصفح"
          : "تم تشغيل التنبيه الصوتي التجريبي بالمتصفح (ملاحظة: ربط تليجرام الفعلي يتطلب TELEGRAM_BOT_TOKEN)",
    });
  }

  return NextResponse.json({ ok: false, message: "إجراء غير مدعوم" }, { status: 400 });
}
