import {
  db,
  areas,
  profiles,
  merchants,
  merchantMembers,
  merchantHours,
  merchantDocuments,
  products,
  productAliases,
  featureFlags,
  consents,
  merchantChannels,
} from "@/db";
import { count, eq } from "drizzle-orm";
import { generateTotpSecret, hashPassword } from "@/lib/auth";
import { normalizeArabic } from "@/lib/arabic";

// Deterministic UUIDs for idempotent seeding
export const SEED_IDS = {
  areaMoharamBek: "11111111-1111-4111-8111-111111111101",
  areaKarmouz: "11111111-1111-4111-8111-111111111102",
  userPatient: "22222222-2222-4222-8222-222222222201",
  userPharmacyA: "22222222-2222-4222-8222-222222222202",
  userPharmacyB: "22222222-2222-4222-8222-222222222203",
  userPharmacyC: "22222222-2222-4222-8222-222222222204",
  userAdmin: "22222222-2222-4222-8222-222222222299",
  merchantA: "33333333-3333-4333-8333-333333333301",
  merchantB: "33333333-3333-4333-8333-333333333302",
  merchantC: "33333333-3333-4333-8333-333333333303",
};

let seededOnce = false;

export async function ensureSeeded() {
  if (seededOnce) return;
  const [{ value: areaCount }] = await db.select({ value: count() }).from(areas);
  if (areaCount > 0) {
    seededOnce = true;
    return;
  }

  // 1. Areas
  await db
    .insert(areas)
    .values([
      { id: SEED_IDS.areaMoharamBek, nameAr: "محرم بك", city: "الإسكندرية", isActive: true },
      { id: SEED_IDS.areaKarmouz, nameAr: "كرموز", city: "الإسكندرية", isActive: false },
    ])
    .onConflictDoNothing();

  // 2. Feature Flags (strict legal MVP defaults)
  await db
    .insert(featureFlags)
    .values([
      {
        key: "prices_enabled",
        enabled: false,
        description: "إظهار الأسعار في الردود (مقفول لحين الموافقة القانونية)",
      },
      {
        key: "rx_image_upload",
        enabled: false,
        description: "رفع صورة الروشتة (مقفول في MVP — يتطلب bucket خاص ومسح EXIF وحذف بعد 7 أيام)",
      },
      {
        key: "whatsapp_cloud_api",
        enabled: false,
        description: "إرسال قوالب WhatsApp Cloud API مدفوعة (مقفول — البايلوت يستخدم wa.me يدوياً)",
      },
      {
        key: "telegram_bot_enabled",
        enabled: true,
        description: "تنبيهات الإيقاظ الفورية عبر Telegram Bot المجاني",
      },
    ])
    .onConflictDoNothing();

  // 3. Medication Catalog (Real Egyptian products + aliases + controlled blocklist)
  const catalog: Array<{
    tradeNameAr: string;
    tradeNameEn: string;
    activeIngredient: string;
    form: string;
    strength: string;
    isBlocked: boolean;
    needsRx: boolean;
    aliases: string[];
  }> = [
    {
      tradeNameAr: "كونكور 5 مجم",
      tradeNameEn: "Concor 5mg",
      activeIngredient: "Bisoprolol",
      form: "أقراص",
      strength: "5mg",
      isBlocked: false,
      needsRx: true,
      aliases: ["كونكور", "كونكور 5", "concor", "بيسوبرولول", "بزوبرولول"],
    },
    {
      tradeNameAr: "بنادول إكسترا",
      tradeNameEn: "Panadol Extra",
      activeIngredient: "Paracetamol + Caffeine",
      form: "أقراص",
      strength: "500mg",
      isBlocked: false,
      needsRx: false,
      aliases: ["بنادول", "بنادول احمر", "بنادول اكسترا", "panadol"],
    },
    {
      tradeNameAr: "أوجمنتين 1 جم",
      tradeNameEn: "Augmentin 1g",
      activeIngredient: "Amoxicillin + Clavulanic Acid",
      form: "أقراص",
      strength: "1000mg",
      isBlocked: false,
      needsRx: true,
      aliases: ["اوجمنتين", "اجمنتين", "اوجمنتين 1 جرام", "augmentin"],
    },
    {
      tradeNameAr: "كليكسان 40 مجم",
      tradeNameEn: "Clexane 40mg",
      activeIngredient: "Enoxaparin Sodium",
      form: "حقن مملوءة",
      strength: "40mg/0.4ml",
      isBlocked: false,
      needsRx: true,
      aliases: ["كليكسان", "كلكسان", "كليكسان 40", "clexane"],
    },
    {
      tradeNameAr: "جلوكوفاج 1000 XR",
      tradeNameEn: "Glucophage 1000 XR",
      activeIngredient: "Metformin",
      form: "أقراص ممتدة المفعول",
      strength: "1000mg",
      isBlocked: false,
      needsRx: true,
      aliases: ["جلوكوفاج", "جلوكوفاج 1000", "ميتفورمين", "glucophage"],
    },
    {
      tradeNameAr: "لانتوس سولوستار",
      tradeNameEn: "Lantus SoloStar",
      activeIngredient: "Insulin Glargine",
      form: "قلم أنسولين",
      strength: "100 IU/ml",
      isBlocked: false,
      needsRx: true,
      aliases: ["لانتوس", "انسولين لانتوس", "قلم لانتوس", "lantus"],
    },
    {
      tradeNameAr: "أوميبرازول / كونترولوك 40",
      tradeNameEn: "Controloc 40mg",
      activeIngredient: "Pantoprazole",
      form: "أقراص",
      strength: "40mg",
      isBlocked: false,
      needsRx: false,
      aliases: ["كونترولوك", "كنترولوك", "بانتوبرازول", "controloc"],
    },
    {
      tradeNameAr: "فنتولين بخاخ",
      tradeNameEn: "Ventolin Evohaler",
      activeIngredient: "Salbutamol",
      form: "بخاخ استنشاق",
      strength: "100mcg",
      isBlocked: false,
      needsRx: false,
      aliases: ["فنتولين", "فنتولين بخاخه", "سالبيوتامول", "ventolin"],
    },
    {
      tradeNameAr: "إلتروكسين 50 مكجم",
      tradeNameEn: "Eltroxin 50mcg",
      activeIngredient: "Levothyroxine",
      form: "أقراص",
      strength: "50mcg",
      isBlocked: false,
      needsRx: true,
      aliases: ["التروكسين", "التروكسين 50", "ثيروكسين", "eltroxin"],
    },
    {
      tradeNameAr: "أوسيكال / كالسيوم د3",
      tradeNameEn: "Osteocare",
      activeIngredient: "Calcium + Magnesium + Vitamin D3",
      form: "أقراص",
      strength: "Standard",
      isBlocked: false,
      needsRx: false,
      aliases: ["اوستيوكير", "كالسيوم", "osteocare"],
    },
    // Controlled / Schedule Substances Blocklist (STRICTLY REJECTED)
    {
      tradeNameAr: "ترامادول (مخدر جدول)",
      tradeNameEn: "Tramadol",
      activeIngredient: "Tramadol Hydrochloride",
      form: "أقراص",
      strength: "225mg",
      isBlocked: true,
      needsRx: true,
      aliases: ["ترامادول", "تامول", "تراماكس", "tramadol", "tamol"],
    },
    {
      tradeNameAr: "زاناكس / ألبرازولام (جدول)",
      tradeNameEn: "Xanax",
      activeIngredient: "Alprazolam",
      form: "أقراص",
      strength: "0.5mg",
      isBlocked: true,
      needsRx: true,
      aliases: ["زاناكس", "زانكس", "البرازولام", "xanax", "alprazolam"],
    },
    {
      tradeNameAr: "ليريكا / بريجابالين (جدول)",
      tradeNameEn: "Lyrica",
      activeIngredient: "Pregabalin",
      form: "كبسولات",
      strength: "150mg",
      isBlocked: true,
      needsRx: true,
      aliases: ["ليريكا", "ليرولين", "بريجابالين", "lyrica", "pregabalin"],
    },
    {
      tradeNameAr: "مورفين / فينتانيل (مخدرات)",
      tradeNameEn: "Morphine",
      activeIngredient: "Morphine Sulfate",
      form: "أمبول",
      strength: "10mg",
      isBlocked: true,
      needsRx: true,
      aliases: ["مورفين", "فينتانيل", "بيثيدين", "morphine", "fentanyl"],
    },
  ];

  for (const item of catalog) {
    const [inserted] = await db
      .insert(products)
      .values({
        tradeNameAr: item.tradeNameAr,
        tradeNameEn: item.tradeNameEn,
        activeIngredient: item.activeIngredient,
        form: item.form,
        strength: item.strength,
        isBlocked: item.isBlocked,
        needsRx: item.needsRx,
      })
      .returning({ id: products.id });

    await db.insert(productAliases).values(
      item.aliases.map((al) => ({
        productId: inserted.id,
        aliasNormalized: normalizeArabic(al),
      }))
    );
  }

  // 4. Pilot Users (Patient, Pharmacy A, Pharmacy B, Pending Pharmacy C, Admin)
  const pilotPass = hashPassword("DawaPilot2026!");

  await db
    .insert(profiles)
    .values([
      {
        id: SEED_IDS.userPatient,
        phoneE164: "+201000000001",
        displayName: "أحمد محمود (مريض - محرم بك)",
        passwordHash: pilotPass,
        role: "patient",
        areaId: SEED_IDS.areaMoharamBek,
        phoneVerified: true,
      },
      {
        id: SEED_IDS.userPharmacyA,
        phoneE164: "+201000000011",
        displayName: "د. سارة — صيدلية الشفاء",
        passwordHash: pilotPass,
        role: "merchant",
        areaId: SEED_IDS.areaMoharamBek,
        phoneVerified: true,
      },
      {
        id: SEED_IDS.userPharmacyB,
        phoneE164: "+201000000012",
        displayName: "د. كريم — صيدلية الأمل",
        passwordHash: pilotPass,
        role: "merchant",
        areaId: SEED_IDS.areaMoharamBek,
        phoneVerified: true,
      },
      {
        id: SEED_IDS.userPharmacyC,
        phoneE164: "+201000000013",
        displayName: "د. طارق — صيدلية النور (قيد التوثيق)",
        passwordHash: pilotPass,
        role: "merchant",
        areaId: SEED_IDS.areaMoharamBek,
        phoneVerified: false,
      },
      {
        id: SEED_IDS.userAdmin,
        phoneE164: "+201000000099",
        displayName: "مشرف المنصة (Admin)",
        passwordHash: hashPassword(crypto.randomUUID()),
        role: "admin",
        areaId: SEED_IDS.areaMoharamBek,
        phoneVerified: true,
        totpSecret: generateTotpSecret(),
        totpEnabled: true,
      },
    ])
    .onConflictDoNothing();

  // Grant Law 151/2020 initial consent for pilot patient
  await db
    .insert(consents)
    .values({
      userId: SEED_IDS.userPatient,
      purpose: "health_data_inquiry",
      version: "v1.0-eg-pdpl-151-2020",
    })
    .onConflictDoNothing();

  // 5. Merchants (2 verified 24h pharmacies + 1 pending unverified pharmacy)
  const now = new Date();
  await db
    .insert(merchants)
    .values([
      {
        id: SEED_IDS.merchantA,
        type: "pharmacy",
        areaId: SEED_IDS.areaMoharamBek,
        nameAr: "صيدلية الشفاء — شارع قناة السويس",
        addressAr: "42 شارع قناة السويس، محرم بك، الإسكندرية",
        phone: "01000000011",
        status: "verified",
        acceptingRequests: true,
        verifiedAt: now,
        lastActiveAt: now,
      },
      {
        id: SEED_IDS.merchantB,
        type: "pharmacy",
        areaId: SEED_IDS.areaMoharamBek,
        nameAr: "صيدلية الأمل — ميدان الرصافة",
        addressAr: "15 ميدان الرصافة، محرم بك، الإسكندرية",
        phone: "01000000012",
        status: "verified",
        acceptingRequests: true,
        verifiedAt: now,
        lastActiveAt: now,
      },
      {
        id: SEED_IDS.merchantC,
        type: "pharmacy",
        areaId: SEED_IDS.areaMoharamBek,
        nameAr: "صيدلية النور — شارع المحكمة (تحت المراجعة)",
        addressAr: "8 شارع المحكمة، محرم بك، الإسكندرية",
        phone: "01000000013",
        status: "pending",
        acceptingRequests: true,
        lastActiveAt: now,
      },
    ])
    .onConflictDoNothing();

  await db
    .insert(merchantMembers)
    .values([
      { merchantId: SEED_IDS.merchantA, userId: SEED_IDS.userPharmacyA, role: "owner" },
      { merchantId: SEED_IDS.merchantB, userId: SEED_IDS.userPharmacyB, role: "owner" },
      { merchantId: SEED_IDS.merchantC, userId: SEED_IDS.userPharmacyC, role: "owner" },
    ])
    .onConflictDoNothing();

  // 24h schedules for verified pharmacies A & B so they are always testable across timezones
  const days = [0, 1, 2, 3, 4, 5, 6];
  for (const mId of [SEED_IDS.merchantA, SEED_IDS.merchantB, SEED_IDS.merchantC]) {
    await db
      .insert(merchantHours)
      .values(
        days.map((d) => ({
          merchantId: mId,
          weekday: d,
          opensAt: "00:00",
          closesAt: "23:59",
          is24h: true,
          isClosed: false,
        }))
      )
      .onConflictDoNothing();
  }

  // Verification checklist records for verified pharmacies A & B (and partial for C)
  for (const mId of [SEED_IDS.merchantA, SEED_IDS.merchantB]) {
    await db.insert(merchantDocuments).values([
      {
        merchantId: mId,
        kind: "pharmacy_license",
        licenseNo: `LIC-ALX-${mId.slice(-4)}`,
        notes: "رخصة مزاولة سارية",
        reviewedBy: SEED_IDS.userAdmin,
        reviewedAt: now,
      },
      {
        merchantId: mId,
        kind: "syndicate_card",
        licenseNo: `SYN-ALX-${mId.slice(-4)}`,
        notes: "كارنيه نقابة الصيادلة للمدير المسؤول",
        reviewedBy: SEED_IDS.userAdmin,
        reviewedAt: now,
      },
      {
        merchantId: mId,
        kind: "phone_call_check",
        notes: "تم الاتصال على الرقم المعلن والتأكد من الهوية",
        reviewedBy: SEED_IDS.userAdmin,
        reviewedAt: now,
      },
      {
        merchantId: mId,
        kind: "field_visit_check",
        notes: "تمت الزيارة الميدانية في محرم بك ومطابقة اللافتة والرخصة",
        reviewedBy: SEED_IDS.userAdmin,
        reviewedAt: now,
      },
    ]);
  }

  // Pending Pharmacy C only uploaded license number (missing phone call & field visit -> stays pending!)
  await db.insert(merchantDocuments).values({
    merchantId: SEED_IDS.merchantC,
    kind: "pharmacy_license",
    licenseNo: "LIC-ALX-PEND-03",
    notes: "في انتظار مكالمة التأكيد والزيارة الميدانية",
  });

  // Ensure phone channel is present for verified pharmacies
  await db
    .insert(merchantChannels)
    .values([
      { merchantId: SEED_IDS.merchantA, channel: "phone", address: "01000000011", verifiedAt: now },
      { merchantId: SEED_IDS.merchantB, channel: "phone", address: "01000000012", verifiedAt: now },
    ])
    .onConflictDoNothing();

  // Verify admin exists
  const [adminRow] = await db
    .select({ id: profiles.id })
    .from(profiles)
    .where(eq(profiles.id, SEED_IDS.userAdmin))
    .limit(1);
  if (adminRow) {
    seededOnce = true;
  }
}
