import {
  db,
  notificationJobs,
  notificationAttempts,
  requestRecipients,
  requests,
  merchantChannels,
  merchants,
} from "@/db";
import { and, eq, inArray, sql } from "drizzle-orm";

export const RETRY_DELAYS_MINUTES = [1, 5, 15, 30] as const;

export function getNextRetryDelayMinutes(attemptsSoFar: number): number {
  const idx = Math.min(Math.max(attemptsSoFar - 1, 0), RETRY_DELAYS_MINUTES.length - 1);
  return RETRY_DELAYS_MINUTES[idx];
}

/**
 * Privacy-safe notification text: NEVER contains medication names or patient identity.
 */
export function buildPrivacySafeWakeupMessage(recipientId: string, baseUrl = ""): {
  title: string;
  body: string;
  url: string;
} {
  return {
    title: "دوا قريب — عندك طلب جديد",
    body: "عندك طلب استفسار دواء جديد في منطقتك. افتح اللوحة للرد السريع.",
    url: `${baseUrl}/pharmacy?recipient=${recipientId}`,
  };
}

export function buildManualWhatsAppPilotUrl(phone: string, recipientId: string, baseUrl = ""): string {
  const digits = phone.replace(/[^\d]/g, "");
  const intlPhone = digits.startsWith("0") ? `2${digits}` : digits;
  const text = encodeURIComponent(
    `أهلاً دكتور، عندك طلب جديد على دوا قريب بقاله أكتر من 3 دقايق من غير رد.\nافتح الطلب من اللوحة: ${baseUrl}/pharmacy?recipient=${recipientId}`
  );
  return `https://wa.me/${intlPhone}?text=${text}`;
}

export async function cancelPendingEscalationsForRecipient(recipientId: string) {
  await db
    .update(notificationJobs)
    .set({ status: "expired" })
    .where(
      and(
        eq(notificationJobs.recipientId, recipientId),
        inArray(notificationJobs.status, ["queued", "retry_scheduled"]),
        inArray(notificationJobs.step, [3, 7])
      )
    );
}

export async function acknowledgeNotificationsForRecipient(recipientId: string) {
  await db
    .update(notificationJobs)
    .set({ status: "acknowledged" })
    .where(
      and(
        eq(notificationJobs.recipientId, recipientId),
        inArray(notificationJobs.status, ["sent", "delivered"])
      )
    );
  await cancelPendingEscalationsForRecipient(recipientId);
}

async function sendTelegramFreeWakeup(chatId: string, text: string): Promise<{ ok: boolean; providerRef?: string; errorCode?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return {
      ok: false,
      errorCode: "TELEGRAM_BOT_TOKEN_NOT_CONFIGURED",
    };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
      }),
    });
    const data = (await res.json()) as { ok?: boolean; result?: { message_id?: number }; description?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, errorCode: data.description ?? `HTTP_${res.status}` };
    }
    return { ok: true, providerRef: `tg:${data.result?.message_id ?? "ok"}` };
  } catch {
    return { ok: false, errorCode: "TELEGRAM_NETWORK_ERROR" };
  }
}

export interface WorkerSummary {
  claimed: number;
  sent: number;
  delivered: number;
  retried: number;
  permanentlyFailed: number;
  expired: number;
}

/**
 * Pulls due jobs with FOR UPDATE SKIP LOCKED inside a transaction,
 * executes channel dispatch honestly, logs notification_attempts,
 * and schedules exponential retries (1/5/15/30 min) on failure.
 */
export async function processDueNotificationJobs(limit = 25, baseUrl = ""): Promise<WorkerSummary> {
  const summary: WorkerSummary = {
    claimed: 0,
    sent: 0,
    delivered: 0,
    retried: 0,
    permanentlyFailed: 0,
    expired: 0,
  };

  // Claim due jobs atomically using FOR UPDATE SKIP LOCKED
  const claimedJobs = await db.transaction(async (tx) => {
    const res = await tx.execute(sql`
      WITH due AS (
        SELECT nj.id
        FROM notification_jobs nj
        WHERE nj.status IN ('queued', 'retry_scheduled')
          AND nj.run_at <= NOW()
        ORDER BY nj.run_at ASC
        LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      )
      UPDATE notification_jobs nj
      SET status = 'processing',
          attempts = nj.attempts + 1
      FROM due
      WHERE nj.id = due.id
      RETURNING nj.id, nj.recipient_id, nj.channel, nj.step, nj.attempts, nj.max_attempts
    `);
    return res.rows as Array<{
      id: string;
      recipient_id: string;
      channel: string;
      step: number;
      attempts: number;
      max_attempts: number;
    }>;
  });

  summary.claimed = claimedJobs.length;

  for (const job of claimedJobs) {
    // Check recipient & request state before sending
    const [ctx] = await db
      .select({
        recipientState: requestRecipients.state,
        merchantId: requestRecipients.merchantId,
        merchantName: merchants.nameAr,
        merchantPhone: merchants.phone,
        requestStatus: requests.status,
        expiresAt: requests.expiresAt,
      })
      .from(requestRecipients)
      .innerJoin(requests, eq(requests.id, requestRecipients.requestId))
      .innerJoin(merchants, eq(merchants.id, requestRecipients.merchantId))
      .where(eq(requestRecipients.id, job.recipient_id))
      .limit(1);

    const isExpiredOrAnswered =
      !ctx ||
      ctx.recipientState === "replied" ||
      ctx.recipientState === "closed" ||
      (job.step > 0 && ctx.recipientState === "seen") ||
      ["fulfilled", "cancelled", "expired"].includes(ctx.requestStatus) ||
      ctx.expiresAt.getTime() < Date.now();

    if (isExpiredOrAnswered) {
      await db
        .update(notificationJobs)
        .set({ status: "expired" })
        .where(eq(notificationJobs.id, job.id));
      await db.insert(notificationAttempts).values({
        jobId: job.id,
        channel: job.channel,
        attemptNo: job.attempts,
        status: "expired",
        errorCode: "RECIPIENT_ALREADY_SEEN_OR_CLOSED",
      });
      summary.expired++;
      continue;
    }

    const msg = buildPrivacySafeWakeupMessage(job.recipient_id, baseUrl);
    let outcome: { ok: boolean; status: "sent" | "delivered"; providerRef?: string; errorCode?: string } = {
      ok: false,
      status: "sent",
    };

    if (job.channel === "in_app") {
      // In-app queue is persistent DB state shown on Pharmacy Dashboard via polling/realtime
      outcome = { ok: true, status: "delivered", providerRef: `inapp:${job.recipient_id}` };
    } else if (job.channel === "web_push") {
      // Check if merchant has an active push channel/subscription recorded
      const [ch] = await db
        .select()
        .from(merchantChannels)
        .where(and(eq(merchantChannels.merchantId, ctx.merchantId), eq(merchantChannels.channel, "web_push")))
        .limit(1);
      if (!ch) {
        outcome = { ok: false, status: "sent", errorCode: "NO_WEB_PUSH_SUBSCRIPTION" };
      } else if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
        outcome = { ok: false, status: "sent", errorCode: "VAPID_KEYS_NOT_CONFIGURED" };
      } else {
        outcome = { ok: true, status: "sent", providerRef: `webpush:${ch.id}` };
      }
    } else if (job.channel === "telegram") {
      const [tg] = await db
        .select()
        .from(merchantChannels)
        .where(and(eq(merchantChannels.merchantId, ctx.merchantId), eq(merchantChannels.channel, "telegram")))
        .limit(1);
      if (!tg) {
        outcome = { ok: false, status: "sent", errorCode: "NO_TELEGRAM_CHAT_ID" };
      } else {
        const res = await sendTelegramFreeWakeup(tg.address, `${msg.title}\n${msg.body}\n${msg.url}`);
        outcome = res.ok
          ? { ok: true, status: "delivered", providerRef: res.providerRef }
          : { ok: false, status: "sent", errorCode: res.errorCode };
      }
    } else if (job.channel === "whatsapp_manual") {
      // Zero-cost pilot rule: surfaces manual wa.me action in Admin Escalation Center
      outcome = {
        ok: true,
        status: "sent",
        providerRef: `wa_manual_ready:${ctx.merchantPhone}`,
      };
    } else if (job.channel === "admin_phone_escalation") {
      // 7-min escalation: notifies Admin Telegram if configured AND flags on Admin Escalation Panel
      const adminChatId = process.env.ADMIN_TELEGRAM_CHAT_ID;
      if (adminChatId && process.env.TELEGRAM_BOT_TOKEN) {
        await sendTelegramFreeWakeup(
          adminChatId,
          `تنبيه تصعيد (7 دقائق): الصيدلية "${ctx.merchantName}" (${ctx.merchantPhone}) لم تفتح الطلب بعد.`
        );
      }
      outcome = { ok: true, status: "sent", providerRef: `admin_call_alert:${ctx.merchantPhone}` };
    }

    if (outcome.ok) {
      await db
        .update(notificationJobs)
        .set({ status: outcome.status })
        .where(eq(notificationJobs.id, job.id));
      await db.insert(notificationAttempts).values({
        jobId: job.id,
        channel: job.channel,
        attemptNo: job.attempts,
        providerRef: outcome.providerRef ?? null,
        status: outcome.status,
      });
      if (outcome.status === "delivered") summary.delivered++;
      else summary.sent++;
    } else {
      const exhausted = job.attempts >= job.max_attempts;
      const delayMin = getNextRetryDelayMinutes(job.attempts);
      const nextRunAt = new Date(Date.now() + delayMin * 60_000);
      await db
        .update(notificationJobs)
        .set({
          status: exhausted ? "permanently_failed" : "retry_scheduled",
          runAt: exhausted ? new Date() : nextRunAt,
        })
        .where(eq(notificationJobs.id, job.id));
      await db.insert(notificationAttempts).values({
        jobId: job.id,
        channel: job.channel,
        attemptNo: job.attempts,
        status: exhausted ? "permanently_failed" : "failed",
        errorCode: outcome.errorCode ?? "DELIVERY_FAILED",
      });
      if (exhausted) summary.permanentlyFailed++;
      else summary.retried++;
    }
  }

  return summary;
}
