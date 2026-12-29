import { db, auditLog, featureFlags } from "@/db";
import { eq } from "drizzle-orm";
import type { AuthUser } from "./auth";

const SENSITIVE_META_KEYS = new Set([
  "drug",
  "medication",
  "rawText",
  "raw_text",
  "note",
  "body",
  "password",
  "passwordHash",
  "totpSecret",
]);

export function scrubMetadata(meta: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE_META_KEYS.has(k)) {
      clean[k] = "[REDACTED_MEDICAL_OR_SECRET]";
    } else {
      clean[k] = v;
    }
  }
  return clean;
}

export async function recordAudit(params: {
  actorId: string | null;
  action: string;
  entity: string;
  entityId: string;
  metadata?: Record<string, unknown>;
}) {
  await db.insert(auditLog).values({
    actorId: params.actorId,
    action: params.action,
    entity: params.entity,
    entityId: params.entityId,
    metadata: scrubMetadata(params.metadata ?? {}),
  });
}

export async function isFeatureEnabled(key: string): Promise<boolean> {
  const [flag] = await db
    .select({ enabled: featureFlags.enabled })
    .from(featureFlags)
    .where(eq(featureFlags.key, key))
    .limit(1);
  return flag?.enabled ?? false;
}

export function isAdminAuthorized(user: AuthUser | null): boolean {
  if (!user || user.role !== "admin") return false;
  // TOTP is mandatory for Admin whenever totpEnabled is true
  if (user.totpEnabled && !user.totpVerified) return false;
  return true;
}
