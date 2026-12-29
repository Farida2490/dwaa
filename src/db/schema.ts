import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  doublePrecision,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const areas = pgTable("areas", {
  id: uuid("id").defaultRandom().primaryKey(),
  nameAr: text("name_ar").notNull(),
  city: text("city").notNull().default("الإسكندرية"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const profiles = pgTable(
  "profiles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    phoneE164: text("phone_e164").notNull().unique(),
    displayName: text("display_name").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role").notNull().default("patient"), // 'patient' | 'merchant' | 'admin'
    areaId: uuid("area_id").references(() => areas.id, { onDelete: "set null" }),
    phoneVerified: boolean("phone_verified").notNull().default(false),
    totpSecret: text("totp_secret"),
    totpEnabled: boolean("totp_enabled").notNull().default(false),
    blockedAt: timestamp("blocked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("profiles_role_check", sql`${table.role} in ('patient', 'merchant', 'admin')`),
  ]
);

export const authNonces = pgTable("auth_nonces", {
  id: uuid("id").defaultRandom().primaryKey(),
  phoneE164: text("phone_e164").notNull(),
  nonce: text("nonce").notNull().unique(),
  otpCodeHash: text("otp_code_hash").notNull(),
  attempts: integer("attempts").notNull().default(0),
  maxAttempts: integer("max_attempts").notNull().default(5),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const merchants = pgTable(
  "merchants",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: text("type").notNull().default("pharmacy"), // extensible: pharmacy, supermarket, attar, lab, tuktuk
    areaId: uuid("area_id")
      .notNull()
      .references(() => areas.id, { onDelete: "restrict" }),
    nameAr: text("name_ar").notNull(),
    addressAr: text("address_ar").notNull(),
    phone: text("phone").notNull(),
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    status: text("status").notNull().default("pending"), // 'pending' | 'verified' | 'suspended'
    acceptingRequests: boolean("accepting_requests").notNull().default(true),
    busyUntil: timestamp("busy_until", { withTimezone: true }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    lastActiveAt: timestamp("last_active_at", { withTimezone: true }).defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "merchants_status_check",
      sql`${table.status} in ('pending', 'verified', 'suspended')`
    ),
    check(
      "merchants_type_check",
      sql`${table.type} in ('pharmacy', 'supermarket', 'attar', 'lab', 'tuktuk')`
    ),
    index("merchants_area_status_idx").on(table.areaId, table.status, table.type),
  ]
);

export const merchantMembers = pgTable(
  "merchant_members",
  {
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("owner"), // 'owner' | 'staff'
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.merchantId, table.userId] }),
    check("merchant_members_role_check", sql`${table.role} in ('owner', 'staff')`),
  ]
);

export const merchantHours = pgTable(
  "merchant_hours",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    weekday: integer("weekday").notNull(), // 0 (Sunday) .. 6 (Saturday)
    opensAt: text("opens_at").notNull().default("09:00"), // HH:MM
    closesAt: text("closes_at").notNull().default("23:59"), // HH:MM (supports overnight e.g. 02:00)
    is24h: boolean("is_24h").notNull().default(false),
    isClosed: boolean("is_closed").notNull().default(false),
  },
  (table) => [
    uniqueIndex("merchant_hours_unique_day").on(table.merchantId, table.weekday),
    check("merchant_hours_weekday_check", sql`${table.weekday} >= 0 and ${table.weekday} <= 6`),
  ]
);

export const merchantDocuments = pgTable(
  "merchant_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // 'pharmacy_license' | 'syndicate_card' | 'phone_call_check' | 'field_visit_check'
    storagePath: text("storage_path"),
    licenseNo: text("license_no"),
    notes: text("notes"),
    reviewedBy: uuid("reviewed_by").references(() => profiles.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "merchant_documents_kind_check",
      sql`${table.kind} in ('pharmacy_license', 'syndicate_card', 'phone_call_check', 'field_visit_check')`
    ),
  ]
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    tradeNameAr: text("trade_name_ar").notNull(),
    tradeNameEn: text("trade_name_en").notNull(),
    activeIngredient: text("active_ingredient").notNull(),
    form: text("form").notNull(),
    strength: text("strength").notNull().default(""),
    isBlocked: boolean("is_blocked").notNull().default(false), // Schedule / Narcotics blocklist
    needsRx: boolean("needs_rx").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("products_blocked_idx").on(table.isBlocked),
  ]
);

export const productAliases = pgTable(
  "product_aliases",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    aliasNormalized: text("alias_normalized").notNull(),
  },
  (table) => [index("product_aliases_norm_idx").on(table.aliasNormalized)]
);

export const requests = pgTable(
  "requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    areaId: uuid("area_id")
      .notNull()
      .references(() => areas.id, { onDelete: "restrict" }),
    merchantType: text("merchant_type").notNull().default("pharmacy"),
    clientUuid: uuid("client_uuid").notNull().unique(),
    note: text("note"),
    status: text("status").notNull().default("submitted"),
    outcomeFound: boolean("outcome_found"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("requests_user_created_idx").on(table.userId, table.createdAt),
    check(
      "requests_status_check",
      sql`${table.status} in ('draft', 'submitted', 'distributing', 'awaiting_responses', 'partially_answered', 'fulfilled', 'cancelled', 'expired')`
    ),
  ]
);

export const requestItems = pgTable("request_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  requestId: uuid("request_id")
    .notNull()
    .references(() => requests.id, { onDelete: "cascade" }),
  productId: uuid("product_id").references(() => products.id, { onDelete: "set null" }),
  rawText: text("raw_text").notNull(),
  qty: integer("qty").notNull().default(1),
});

export const requestRecipients = pgTable(
  "request_recipients",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    requestId: uuid("request_id")
      .notNull()
      .references(() => requests.id, { onDelete: "cascade" }),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    state: text("state").notNull().default("pending"), // 'pending' | 'seen' | 'replied' | 'closed'
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
    seenAt: timestamp("seen_at", { withTimezone: true }),
    repliedAt: timestamp("replied_at", { withTimezone: true }),
    phoneSharedAt: timestamp("phone_shared_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("request_recipients_req_merchant_uidx").on(table.requestId, table.merchantId),
    index("request_recipients_merchant_state_idx").on(table.merchantId, table.state),
    check(
      "request_recipients_state_check",
      sql`${table.state} in ('pending', 'seen', 'replied', 'closed')`
    ),
  ]
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => requestRecipients.id, { onDelete: "cascade" }),
    senderRole: text("sender_role").notNull(), // 'patient' | 'merchant' | 'system'
    kind: text("kind").notNull().default("text"), // 'text' | 'offer' | 'phone_share' | 'system'
    body: text("body").notNull(),
    clientUuid: uuid("client_uuid").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (table) => [
    index("messages_recipient_created_idx").on(table.recipientId, table.createdAt),
    check(
      "messages_sender_role_check",
      sql`${table.senderRole} in ('patient', 'merchant', 'system')`
    ),
    check(
      "messages_kind_check",
      sql`${table.kind} in ('text', 'offer', 'phone_share', 'system')`
    ),
  ]
);

export const replyItems = pgTable(
  "reply_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    messageId: uuid("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    requestItemId: uuid("request_item_id")
      .notNull()
      .references(() => requestItems.id, { onDelete: "cascade" }),
    availability: text("availability").notNull(), // 'yes' | 'no' | 'alternative'
    availableQty: integer("available_qty"),
    altText: text("alt_text"),
  },
  (table) => [
    check(
      "reply_items_availability_check",
      sql`${table.availability} in ('yes', 'no', 'alternative')`
    ),
  ]
);

export const attachments = pgTable("attachments", {
  id: uuid("id").defaultRandom().primaryKey(),
  recipientId: uuid("recipient_id").references(() => requestRecipients.id, { onDelete: "cascade" }),
  requestId: uuid("request_id")
    .notNull()
    .references(() => requests.id, { onDelete: "cascade" }),
  storagePath: text("storage_path").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const pushSubscriptions = pgTable("push_subscriptions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  endpoint: text("endpoint").notNull().unique(),
  p256dh: text("p256dh").notNull(),
  auth: text("auth").notNull(),
  deviceLabel: text("device_label"),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const merchantChannels = pgTable(
  "merchant_channels",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    merchantId: uuid("merchant_id")
      .notNull()
      .references(() => merchants.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(), // 'web_push' | 'telegram' | 'whatsapp_manual' | 'phone'
    address: text("address").notNull(),
    optedInAt: timestamp("opted_in_at", { withTimezone: true }).defaultNow().notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("merchant_channels_unique").on(table.merchantId, table.channel),
    check(
      "merchant_channels_channel_check",
      sql`${table.channel} in ('web_push', 'telegram', 'whatsapp_manual', 'phone')`
    ),
  ]
);

export const notificationJobs = pgTable(
  "notification_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    recipientId: uuid("recipient_id")
      .notNull()
      .references(() => requestRecipients.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(), // 'in_app' | 'web_push' | 'telegram' | 'whatsapp_manual' | 'admin_phone_escalation'
    step: integer("step").notNull().default(0), // 0, 3, 7 minutes
    runAt: timestamp("run_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(4),
    dedupeKey: text("dedupe_key").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("notification_jobs_status_run_idx").on(table.status, table.runAt),
    check(
      "notification_jobs_status_check",
      sql`${table.status} in ('queued', 'processing', 'sent', 'delivered', 'acknowledged', 'failed', 'retry_scheduled', 'permanently_failed', 'expired')`
    ),
  ]
);

export const notificationAttempts = pgTable("notification_attempts", {
  id: uuid("id").defaultRandom().primaryKey(),
  jobId: uuid("job_id")
    .notNull()
    .references(() => notificationJobs.id, { onDelete: "cascade" }),
  channel: text("channel").notNull(),
  attemptNo: integer("attempt_no").notNull(),
  providerRef: text("provider_ref"),
  status: text("status").notNull(),
  errorCode: text("error_code"),
  at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
});

export const consents = pgTable("consents", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  purpose: text("purpose").notNull().default("health_data_inquiry"),
  version: text("version").notNull().default("v1.0-eg-pdpl-151-2020"),
  grantedAt: timestamp("granted_at", { withTimezone: true }).defaultNow().notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
});

export const reports = pgTable("reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  reporterId: uuid("reporter_id")
    .notNull()
    .references(() => profiles.id, { onDelete: "cascade" }),
  recipientId: uuid("recipient_id")
    .notNull()
    .references(() => requestRecipients.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("open"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    actorId: uuid("actor_id"),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().default({}).notNull(),
    at: timestamp("at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("audit_log_at_idx").on(table.at)]
);

export const featureFlags = pgTable("feature_flags", {
  key: text("key").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  description: text("description").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});
