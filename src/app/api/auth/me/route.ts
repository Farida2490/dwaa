import { NextResponse } from "next/server";
import {
  db,
  areas,
  consents,
  merchantMembers,
  merchants,
  featureFlags,
} from "@/db";
import { and, eq, isNull, or, lte, sql } from "drizzle-orm";
import { getSessionUser } from "@/lib/auth";
import { ensureSeeded, SEED_IDS } from "@/db/seed";

export const dynamic = "force-dynamic";

export async function GET() {
  await ensureSeeded();
  const user = await getSessionUser();

  const activeAreas = await db
    .select({ id: areas.id, nameAr: areas.nameAr, city: areas.city })
    .from(areas)
    .where(eq(areas.isActive, true));

  const flagsRows = await db.select().from(featureFlags);
  const flags = Object.fromEntries(flagsRows.map((f) => [f.key, f.enabled]));

  const areaId = user?.areaId ?? activeAreas[0]?.id ?? SEED_IDS.areaMoharamBek;
  const now = new Date();
  const [{ count: openPharmacyCount }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(merchants)
    .where(
      and(
        eq(merchants.areaId, areaId),
        eq(merchants.type, "pharmacy"),
        eq(merchants.status, "verified"),
        eq(merchants.acceptingRequests, true),
        or(isNull(merchants.busyUntil), lte(merchants.busyUntil, now))
      )
    );

  if (!user) {
    return NextResponse.json({
      authenticated: false,
      user: null,
      hasConsent: false,
      merchant: null,
      areas: activeAreas,
      openPharmacyCount,
      flags,
    });
  }

  const [consent] = await db
    .select({ id: consents.id, grantedAt: consents.grantedAt, version: consents.version })
    .from(consents)
    .where(
      and(
        eq(consents.userId, user.id),
        eq(consents.purpose, "health_data_inquiry"),
        isNull(consents.revokedAt)
      )
    )
    .limit(1);

  const [membership] = await db
    .select({
      merchantId: merchantMembers.merchantId,
      memberRole: merchantMembers.role,
      nameAr: merchants.nameAr,
      status: merchants.status,
      acceptingRequests: merchants.acceptingRequests,
      busyUntil: merchants.busyUntil,
    })
    .from(merchantMembers)
    .innerJoin(merchants, eq(merchants.id, merchantMembers.merchantId))
    .where(eq(merchantMembers.userId, user.id))
    .limit(1);

  return NextResponse.json({
    authenticated: true,
    user,
    hasConsent: Boolean(consent),
    consent,
    merchant: membership ?? null,
    areas: activeAreas,
    openPharmacyCount,
    flags,
  });
}
