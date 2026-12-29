import { NextRequest, NextResponse } from "next/server";
import {
  db,
  merchants,
  merchantDocuments,
  requests,
  requestRecipients,
  notificationJobs,
  notificationAttempts,
  products,
  featureFlags,
  auditLog,
  reports,
} from "@/db";
import { desc, eq, sql } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { isAdminAuthorized } from "@/lib/privacy";
import { buildManualWhatsAppPilotUrl } from "@/lib/notifications";
import { expireStaleRequests } from "@/lib/services/requests";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!isAdminAuthorized(user)) {
    return NextResponse.json(
      { ok: false, code: "ADMIN_TOTP_REQUIRED", message: "مطلوب صلاحية مشرف + التحقق الثنائي TOTP" },
      { status: 403 }
    );
  }

  await expireStaleRequests();

  const allMerchants = await db.select().from(merchants).orderBy(desc(merchants.createdAt));
  const allDocs = await db.select().from(merchantDocuments);

  const merchantsWithDocs = allMerchants.map((m) => {
    const docs = allDocs.filter((d) => d.merchantId === m.id);
    const hasLicense = docs.some((d) => d.kind === "pharmacy_license");
    const hasSyndicate = docs.some((d) => d.kind === "syndicate_card");
    const hasPhoneCheck = docs.some((d) => d.kind === "phone_call_check");
    const hasFieldVisit = docs.some((d) => d.kind === "field_visit_check");
    const inactiveOver24h =
      m.status === "verified" &&
      m.lastActiveAt &&
      Date.now() - m.lastActiveAt.getTime() > 24 * 60 * 60 * 1000;

    return {
      ...m,
      documents: docs,
      checklist: { hasLicense, hasSyndicate, hasPhoneCheck, hasFieldVisit },
      inactiveOver24h: Boolean(inactiveOver24h),
    };
  });

  // Escalations & Notification Jobs
  const origin = req.nextUrl.origin || "";
  const jobsRes = await db.execute(sql`
    SELECT
      nj.id,
      nj.recipient_id AS "recipientId",
      nj.channel,
      nj.step,
      nj.run_at AS "runAt",
      nj.status,
      nj.attempts,
      nj.max_attempts AS "maxAttempts",
      rr.state AS "recipientState",
      m.name_ar AS "merchantName",
      m.phone AS "merchantPhone"
    FROM notification_jobs nj
    JOIN request_recipients rr ON rr.id = nj.recipient_id
    JOIN merchants m ON m.id = rr.merchant_id
    ORDER BY nj.created_at DESC
    LIMIT 60
  `);

  const jobs = (jobsRes.rows as Array<Record<string, unknown>>).map((j) => ({
    ...j,
    waManualUrl:
      j.channel === "whatsapp_manual"
        ? buildManualWhatsAppPilotUrl(String(j.merchantPhone ?? ""), String(j.recipientId ?? ""), origin)
        : null,
  }));

  const recentAttempts = await db
    .select()
    .from(notificationAttempts)
    .orderBy(desc(notificationAttempts.at))
    .limit(40);

  // MVP Metrics
  const [{ totalRequests }] = await db
    .select({ totalRequests: sql<number>`count(*)::int` })
    .from(requests);

  const [{ answeredRequests }] = await db
    .select({
      answeredRequests: sql<number>`count(distinct ${requestRecipients.requestId})::int`,
    })
    .from(requestRecipients)
    .where(eq(requestRecipients.state, "replied"));

  const [{ foundCount }] = await db
    .select({ foundCount: sql<number>`count(*)::int` })
    .from(requests)
    .where(eq(requests.outcomeFound, true));

  const [{ escalatedCount }] = await db
    .select({ escalatedCount: sql<number>`count(distinct ${notificationJobs.recipientId})::int` })
    .from(notificationJobs)
    .where(sql`${notificationJobs.step} >= 3 AND ${notificationJobs.status} IN ('sent', 'delivered')`);

  const avgRes = await db.execute(sql`
    SELECT COALESCE(ROUND(AVG(EXTRACT(EPOCH FROM (rr.replied_at - r.created_at)) / 60.0), 1), 0) AS avg_min
    FROM request_recipients rr
    JOIN requests r ON r.id = rr.request_id
    WHERE rr.replied_at IS NOT NULL
  `);
  const avgFirstResponseMin = Number((avgRes.rows[0] as { avg_min?: string | number })?.avg_min ?? 0);

  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [{ weeklyActivePharmacies }] = await db
    .select({ weeklyActivePharmacies: sql<number>`count(*)::int` })
    .from(merchants)
    .where(sql`${merchants.status} = 'verified' AND ${merchants.lastActiveAt} >= ${sevenDaysAgo}`);

  const allProducts = await db
    .select()
    .from(products)
    .orderBy(desc(products.isBlocked), products.tradeNameAr);

  const flags = await db.select().from(featureFlags);
  const logs = await db.select().from(auditLog).orderBy(desc(auditLog.at)).limit(40);
  const openReports = await db.select().from(reports).orderBy(desc(reports.createdAt)).limit(20);

  return NextResponse.json({
    ok: true,
    metrics: {
      totalRequests,
      responseRatePct: totalRequests > 0 ? Math.round((answeredRequests / totalRequests) * 100) : 0,
      foundRatePct: totalRequests > 0 ? Math.round((foundCount / totalRequests) * 100) : 0,
      avgFirstResponseMin,
      escalationCount: escalatedCount,
      weeklyActivePharmacies,
    },
    merchants: merchantsWithDocs,
    jobs,
    recentAttempts,
    products: allProducts,
    flags,
    auditLogs: logs,
    reports: openReports,
  });
}
