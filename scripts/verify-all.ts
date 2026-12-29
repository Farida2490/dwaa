import "dotenv/config";
import assert from "node:assert/strict";
import crypto from "node:crypto";

import { db, pool, requestRecipients, notificationJobs, consents, requests } from "../src/db";
import { eq } from "drizzle-orm";
import { ensureSeeded, SEED_IDS } from "../src/db/seed";
import { isMerchantOpenNow, normalizeArabic, normalizeEgyptPhone } from "../src/lib/arabic";
import { generateTotpCode, verifyTotpCode } from "../src/lib/auth";
import {
  acknowledgeNotificationsForRecipient,
  buildPrivacySafeWakeupMessage,
  getNextRetryDelayMinutes,
  processDueNotificationJobs,
} from "../src/lib/notifications";
import { createRequestTransaction } from "../src/lib/services/requests";
import { verifyRecipientAccess } from "../src/lib/services/access";
import { sql } from "drizzle-orm";

async function runTests() {
  console.log("1. Seeding idempotent pilot database...");
  await ensureSeeded();

  // --- UNIT TESTS ---
  console.log("2. Running Unit Tests (Arabic, Phone, Overnight Hours, TOTP, Retry, Privacy)...");
  assert.equal(normalizeArabic("أوجمنتين إكسترا آمنة"), "اوجمنتين اكسترا امنه");
  assert.equal(normalizeArabic("بنادول إكسترا"), normalizeArabic("بنادول اكسترا"));
  assert.equal(normalizeEgyptPhone("01012345678"), "+201012345678");
  assert.equal(normalizeEgyptPhone("12345"), null);

  // Overnight shift 10:00 -> 02:00 at 01:00 Cairo time
  const cairo1am = new Date("2026-03-10T23:00:00.000Z"); // 01:00 AM next day in Cairo (UTC+2)
  const overnightHours = [
    { weekday: 2, opensAt: "10:00", closesAt: "02:00", is24h: false, isClosed: false },
    { weekday: 3, opensAt: "10:00", closesAt: "02:00", is24h: false, isClosed: false },
  ];
  assert.equal(isMerchantOpenNow(overnightHours, cairo1am), true, "Overnight shift must be open at 01:00 Cairo");

  assert.deepEqual(
    [1, 2, 3, 4].map((a) => getNextRetryDelayMinutes(a)),
    [1, 5, 15, 30]
  );

  const safeWakeup = buildPrivacySafeWakeupMessage("abc-123");
  assert.ok(!safeWakeup.title.includes("كونكور") && !safeWakeup.body.includes("بنادول"));

  const PILOT_ADMIN_TOTP_SECRET = "JBSWY3DPEHPK3PXP"; // مفتاح اختبار فقط
  const validTotp = generateTotpCode(PILOT_ADMIN_TOTP_SECRET);
  assert.equal(verifyTotpCode(PILOT_ADMIN_TOTP_SECRET, validTotp), true);
  assert.equal(verifyTotpCode(PILOT_ADMIN_TOTP_SECRET, "000000"), false);

  // --- INTEGRATION & LEGAL TESTS ---
  console.log("3. Running Legal & Transactional Tests...");
  // Controlled substance blocklist
  const blockedRes = await createRequestTransaction({
    userId: SEED_IDS.userPatient,
    areaId: SEED_IDS.areaMoharamBek,
    clientUuid: crypto.randomUUID(),
    items: [{ rawText: "ترامادول 225", qty: 1 }],
  });
  assert.equal(blockedRes.ok, false);
  assert.equal(blockedRes.code, "CONTROLLED_SUBSTANCE_BLOCKED");

  // Consent enforcement: create temp user without consent
  const noConsentId = crypto.randomUUID();
  await db.execute(sql`
    INSERT INTO profiles (id, phone_e164, display_name, password_hash, role, area_id)
    VALUES (${noConsentId}, '+201099998888', 'مستخدم بدون موافقة', 'x:y', 'patient', ${SEED_IDS.areaMoharamBek})
  `);
  const noConsentRes = await createRequestTransaction({
    userId: noConsentId,
    areaId: SEED_IDS.areaMoharamBek,
    clientUuid: crypto.randomUUID(),
    items: [{ rawText: "بنادول", qty: 1 }],
  });
  assert.equal(noConsentRes.ok, false);
  assert.equal(noConsentRes.code, "CONSENT_REQUIRED");
  await db.execute(sql`DELETE FROM profiles WHERE id = ${noConsentId}`);

  // Atomic request creation & idempotency
  const clientUuid = crypto.randomUUID();
  const created1 = await createRequestTransaction({
    userId: SEED_IDS.userPatient,
    areaId: SEED_IDS.areaMoharamBek,
    clientUuid,
    items: [{ rawText: "كونكور 5 مجم", qty: 2 }],
    note: "اختبار العزل",
  });
  assert.equal(created1.ok, true);
  assert.equal(created1.recipientCount, 2, "Only 2 verified pharmacies (A & B) should receive; pending C must NOT!");

  const created2 = await createRequestTransaction({
    userId: SEED_IDS.userPatient,
    areaId: SEED_IDS.areaMoharamBek,
    clientUuid,
    items: [{ rawText: "كونكور 5 مجم", qty: 2 }],
  });
  assert.equal(created2.ok, true);
  assert.equal(created2.requestId, created1.requestId, "Idempotent clientUuid must return same request");

  // Verify pending Pharmacy C did NOT receive the request
  const recips = await db
    .select()
    .from(requestRecipients)
    .where(eq(requestRecipients.requestId, created1.requestId!));
  assert.equal(recips.some((r) => r.merchantId === SEED_IDS.merchantC), false);

  const recipA = recips.find((r) => r.merchantId === SEED_IDS.merchantA)!;
  const recipB = recips.find((r) => r.merchantId === SEED_IDS.merchantB)!;
  assert.ok(recipA && recipB);

  // --- SECURITY & ISOLATION TESTS ---
  console.log("4. Running Security & PostgreSQL RLS Isolation Tests (dawa_app role)...");
  // API-level access check: Pharmacy A CANNOT access Pharmacy B's recipient thread
  const crossAccess = await verifyRecipientAccess(recipB.id, SEED_IDS.userPharmacyA);
  assert.equal(crossAccess, null, "Pharmacy A MUST NOT access Pharmacy B recipientId");
  const validAccess = await verifyRecipientAccess(recipA.id, SEED_IDS.userPharmacyA);
  assert.equal(validAccess?.viewerRole, "merchant");

  // Database-level RLS check using non-superuser role `dawa_app`
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SET LOCAL ROLE dawa_app");
    await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [SEED_IDS.userPharmacyA]);
    await client.query(`SELECT set_config('app.current_user_role', 'merchant', true)`);

    // Pharmacy A querying request_recipients can ONLY see its own row, NEVER Pharmacy B's row!
    const rlsRecips = await client.query(
      `SELECT id, merchant_id FROM request_recipients WHERE request_id = $1`,
      [created1.requestId]
    );
    assert.equal(rlsRecips.rows.length, 1);
    assert.equal(rlsRecips.rows[0].merchant_id, SEED_IDS.merchantA);

    // Pharmacy A querying merchant_documents cannot see Pharmacy B's documents
    const rlsDocs = await client.query(
      `SELECT id FROM merchant_documents WHERE merchant_id = $1`,
      [SEED_IDS.merchantB]
    );
    assert.equal(rlsDocs.rows.length, 0);

    // Pharmacy A querying pharmacy_visible_requests has NO user_id column and shared_patient_phone is NULL
    const viewRes = await client.query(
      `SELECT * FROM pharmacy_visible_requests WHERE recipient_id = $1`,
      [recipA.id]
    );
    assert.equal(viewRes.rows.length, 1);
    assert.equal("user_id" in viewRes.rows[0], false);
    assert.equal(viewRes.rows[0].shared_patient_phone, null);

    // Patient cannot escalate role to 'admin' under RLS
    await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [SEED_IDS.userPatient]);
    await client.query(`SELECT set_config('app.current_user_role', 'patient', true)`);
    let escalationBlocked = false;
    try {
      await client.query(`UPDATE profiles SET role = 'admin' WHERE id = $1`, [SEED_IDS.userPatient]);
    } catch {
      escalationBlocked = true;
    }
    assert.equal(escalationBlocked, true, "RLS WITH CHECK must block role self-escalation");

    await client.query("ROLLBACK");
  } finally {
    client.release();
  }

  // --- NOTIFICATION ESCALATION & RETRY TEST ---
  console.log("5. Running Notification Queue & Escalation Cancellation Tests...");
  await acknowledgeNotificationsForRecipient(recipA.id);
  const recipAJobs = await db
    .select()
    .from(notificationJobs)
    .where(eq(notificationJobs.recipientId, recipA.id));
  const step3Job = recipAJobs.find((j) => j.step === 3);
  const step7Job = recipAJobs.find((j) => j.step === 7);
  assert.equal(step3Job?.status, "expired", "Step 3 escalation must cancel when seen");
  assert.equal(step7Job?.status, "expired", "Step 7 escalation must cancel when seen");

  // Run worker to verify FOR UPDATE SKIP LOCKED executes cleanly
  const workerSummary = await processDueNotificationJobs(10);
  assert.ok(workerSummary.claimed >= 0);

  // Cleanup test request so pilot DB stays clean
  await db.delete(requests).where(eq(requests.id, created1.requestId!));
  await db.delete(consents).where(eq(consents.userId, noConsentId));

  console.log("✅ ALL UNIT, INTEGRATION, RLS ISOLATION, AND RELIABILITY TESTS PASSED!");
  await pool.end();
}

runTests().catch((err) => {
  console.error("❌ TEST SUITE FAILED:", err);
  process.exit(1);
});
