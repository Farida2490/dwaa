import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { db, requests, requestItems, requestRecipients } from "@/db";
import { desc, eq, inArray } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { createRequestTransaction, expireStaleRequests } from "@/lib/services/requests";
import { SEED_IDS } from "@/db/seed";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول" }, { status: 401 });
  }

  await expireStaleRequests();

  const myRequests = await db
    .select()
    .from(requests)
    .where(eq(requests.userId, user.id))
    .orderBy(desc(requests.createdAt))
    .limit(30);

  if (myRequests.length === 0) {
    return NextResponse.json({ ok: true, requests: [] });
  }

  const reqIds = myRequests.map((r) => r.id);
  const items = await db
    .select()
    .from(requestItems)
    .where(inArray(requestItems.requestId, reqIds));

  const recips = await db
    .select({
      id: requestRecipients.id,
      requestId: requestRecipients.requestId,
      state: requestRecipients.state,
    })
    .from(requestRecipients)
    .where(inArray(requestRecipients.requestId, reqIds));

  const enriched = myRequests.map((r) => {
    const rItems = items.filter((it) => it.requestId === r.id);
    const rRecips = recips.filter((rc) => rc.requestId === r.id);
    return {
      ...r,
      items: rItems,
      totalRecipients: rRecips.length,
      repliedCount: rRecips.filter((rc) => rc.state === "replied").length,
      seenCount: rRecips.filter((rc) => rc.state === "seen" || rc.state === "replied").length,
    };
  });

  return NextResponse.json({ ok: true, requests: enriched });
}

export async function POST(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "يلزم تسجيل الدخول أولاً" }, { status: 401 });
  }

  let body: {
    clientUuid?: string;
    areaId?: string;
    note?: string;
    items?: Array<{ productId?: string | null; rawText: string; qty: number }>;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, message: "بيانات غير صالحة" }, { status: 400 });
  }

  const clientUuid =
    body.clientUuid && /^[0-9a-f-]{36}$/i.test(body.clientUuid)
      ? body.clientUuid
      : crypto.randomUUID();

  const origin = req.nextUrl.origin || "";

  const result = await createRequestTransaction({
    userId: user.id,
    areaId: body.areaId || user.areaId || SEED_IDS.areaMoharamBek,
    clientUuid,
    note: body.note,
    items: body.items ?? [],
    baseUrl: origin,
  });

  if (!result.ok) {
    const statusMap: Record<string, number> = {
      CONSENT_REQUIRED: 403,
      CONTROLLED_SUBSTANCE_BLOCKED: 422,
      RATE_LIMIT_EXCEEDED: 429,
      NO_OPEN_PHARMACIES: 409,
      INVALID_ITEMS: 400,
    };
    return NextResponse.json(result, { status: statusMap[result.code ?? ""] ?? 400 });
  }

  return NextResponse.json(result, { status: 201 });
}
