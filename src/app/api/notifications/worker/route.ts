import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { isAdminAuthorized } from "@/lib/privacy";
import { processDueNotificationJobs } from "@/lib/notifications";
import { expireStaleRequests } from "@/lib/services/requests";

export async function POST(req: NextRequest) {
  const cronSecret = req.headers.get("x-cron-secret");
  const validCron =
    Boolean(process.env.CRON_SECRET) && cronSecret === process.env.CRON_SECRET;

  if (!validCron) {
    const user = await getSessionUser();
    if (!isAdminAuthorized(user)) {
      return NextResponse.json({ ok: false, message: "غير مصرح" }, { status: 403 });
    }
  }

  await expireStaleRequests();
  const summary = await processDueNotificationJobs(50, req.nextUrl.origin || "");
  return NextResponse.json({ ok: true, summary });
}
