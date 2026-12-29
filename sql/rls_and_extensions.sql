-- Enable pg_trgm for Arabic fuzzy matching
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Immutable Arabic normalization function: unifies أ/إ/آ->ا, ة->ه, ى->ي and strips tashkeel
CREATE OR REPLACE FUNCTION normalize_arabic(input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT trim(
    regexp_replace(
      translate(
        regexp_replace(lower(input), '[\u064B-\u065F\u0670]', '', 'g'),
        'أإآةى',
        'اااهي'
      ),
      '\s+',
      ' ',
      'g'
    )
  );
$$;

-- Trigram indexes for fast Arabic and English medication lookup
CREATE INDEX IF NOT EXISTS product_aliases_trgm_idx
  ON product_aliases USING gin (alias_normalized gin_trgm_ops);
CREATE INDEX IF NOT EXISTS products_trade_ar_trgm_idx
  ON products USING gin (trade_name_ar gin_trgm_ops);
CREATE INDEX IF NOT EXISTS products_trade_en_trgm_idx
  ON products USING gin (trade_name_en gin_trgm_ops);
CREATE INDEX IF NOT EXISTS products_ingredient_trgm_idx
  ON products USING gin (active_ingredient gin_trgm_ops);

-- Privacy-safe view for pharmacies: NEVER exposes requests.user_id
CREATE OR REPLACE VIEW pharmacy_visible_requests AS
SELECT
  rr.id AS recipient_id,
  rr.merchant_id,
  rr.state,
  rr.notified_at,
  rr.seen_at,
  rr.replied_at,
  rr.phone_shared_at,
  r.id AS request_id,
  r.area_id,
  r.merchant_type,
  r.note,
  r.status AS request_status,
  r.expires_at,
  r.created_at,
  CASE
    WHEN rr.phone_shared_at IS NOT NULL THEN p.phone_e164
    ELSE NULL
  END AS shared_patient_phone,
  CASE
    WHEN rr.phone_shared_at IS NOT NULL THEN p.display_name
    ELSE NULL
  END AS shared_patient_name
FROM request_recipients rr
JOIN requests r ON r.id = rr.request_id
JOIN profiles p ON p.id = r.user_id;

-- Create non-superuser role for RLS verification and isolated queries
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dawa_app') THEN
    CREATE ROLE dawa_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO dawa_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO dawa_app;
GRANT SELECT ON pharmacy_visible_requests TO dawa_app;

-- Enable RLS (deny-by-default) on every sensitive table
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchants ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE request_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE request_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE reply_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE merchant_channels ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE consents ENABLE ROW LEVEL SECURITY;
ALTER TABLE reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

-- Helper functions to read session context safely
CREATE OR REPLACE FUNCTION app_uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION app_role() RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('app.current_user_role', true), ''), 'anonymous');
$$;

-- SECURITY DEFINER helpers break circular RLS recursion cleanly
CREATE OR REPLACE FUNCTION rls_is_request_owner(req_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM requests r WHERE r.id = req_id AND r.user_id = app_uid());
$$;

CREATE OR REPLACE FUNCTION rls_is_merchant_member(m_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM merchant_members mm WHERE mm.merchant_id = m_id AND mm.user_id = app_uid());
$$;

CREATE OR REPLACE FUNCTION rls_is_merchant_assigned(req_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (
    SELECT 1 FROM request_recipients rr
    JOIN merchant_members mm ON mm.merchant_id = rr.merchant_id
    WHERE rr.request_id = req_id AND mm.user_id = app_uid()
  );
$$;

-- Drop existing policies before recreating idempotently
DO $$
DECLARE r record;
BEGIN
  FOR r IN (
    SELECT tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
  ) LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', r.policyname, r.tablename);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION rls_current_profile_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT p.role FROM profiles p WHERE p.id = app_uid();
$$;

-- PROFILES: user reads/updates own profile (cannot escalate role via WITH CHECK), admin reads all
CREATE POLICY profiles_self_select ON profiles FOR SELECT
  USING (id = app_uid() OR app_role() = 'admin');
CREATE POLICY profiles_self_update ON profiles FOR UPDATE
  USING (id = app_uid())
  WITH CHECK (id = app_uid() AND role = rls_current_profile_role());

-- MERCHANTS: members see own merchant, admin sees all
CREATE POLICY merchants_member_select ON merchants FOR SELECT
  USING (app_role() = 'admin' OR rls_is_merchant_member(merchants.id));
CREATE POLICY merchants_member_update ON merchants FOR UPDATE
  USING (
    app_role() = 'admin'
    OR EXISTS (SELECT 1 FROM merchant_members mm WHERE mm.merchant_id = merchants.id AND mm.user_id = app_uid() AND mm.role = 'owner')
  );

-- MERCHANT_MEMBERS: only own membership or admin
CREATE POLICY merchant_members_select ON merchant_members FOR SELECT
  USING (user_id = app_uid() OR app_role() = 'admin');

-- MERCHANT_HOURS: merchant members or admin
CREATE POLICY merchant_hours_select ON merchant_hours FOR SELECT
  USING (app_role() = 'admin' OR rls_is_merchant_member(merchant_hours.merchant_id));
CREATE POLICY merchant_hours_write ON merchant_hours FOR ALL
  USING (app_role() = 'admin' OR rls_is_merchant_member(merchant_hours.merchant_id));

-- MERCHANT_DOCUMENTS: strict owner/admin only (never visible to patients or other pharmacies)
CREATE POLICY merchant_documents_strict ON merchant_documents FOR ALL
  USING (app_role() = 'admin' OR rls_is_merchant_member(merchant_documents.merchant_id));

-- REQUESTS: patient sees own requests ONLY; assigned pharmacy can read via pharmacy_visible_requests
CREATE POLICY requests_patient_select ON requests FOR SELECT
  USING (user_id = app_uid() OR app_role() = 'admin' OR rls_is_merchant_assigned(requests.id));
CREATE POLICY requests_patient_insert ON requests FOR INSERT
  WITH CHECK (user_id = app_uid());
CREATE POLICY requests_patient_update ON requests FOR UPDATE
  USING (user_id = app_uid() OR app_role() = 'admin');

-- REQUEST_ITEMS: patient who owns request, assigned merchant, or admin
CREATE POLICY request_items_select ON request_items FOR SELECT
  USING (app_role() = 'admin' OR rls_is_request_owner(request_items.request_id) OR rls_is_merchant_assigned(request_items.request_id));

-- REQUEST_RECIPIENTS: CRITICAL ISOLATION - patient sees recipients of own request; pharmacy sees ONLY its own merchant_id rows!
CREATE POLICY recipients_isolation_select ON request_recipients FOR SELECT
  USING (app_role() = 'admin' OR rls_is_request_owner(request_recipients.request_id) OR rls_is_merchant_member(request_recipients.merchant_id));
CREATE POLICY recipients_merchant_update ON request_recipients FOR UPDATE
  USING (app_role() = 'admin' OR rls_is_request_owner(request_recipients.request_id) OR rls_is_merchant_member(request_recipients.merchant_id));

-- MESSAGES: isolated strictly to the recipient thread owner (patient of request OR member of that recipient's merchant)
CREATE POLICY messages_thread_select ON messages FOR SELECT
  USING (
    app_role() = 'admin'
    OR EXISTS (
      SELECT 1 FROM request_recipients rr
      JOIN requests r ON r.id = rr.request_id
      WHERE rr.id = messages.recipient_id AND r.user_id = app_uid()
    )
    OR EXISTS (
      SELECT 1 FROM request_recipients rr
      JOIN merchant_members mm ON mm.merchant_id = rr.merchant_id
      WHERE rr.id = messages.recipient_id AND mm.user_id = app_uid()
    )
  );
CREATE POLICY messages_thread_insert ON messages FOR INSERT
  WITH CHECK (
    (sender_role = 'patient' AND EXISTS (
      SELECT 1 FROM request_recipients rr
      JOIN requests r ON r.id = rr.request_id
      WHERE rr.id = messages.recipient_id AND r.user_id = app_uid()
    ))
    OR
    (sender_role = 'merchant' AND EXISTS (
      SELECT 1 FROM request_recipients rr
      JOIN merchant_members mm ON mm.merchant_id = rr.merchant_id
      WHERE rr.id = messages.recipient_id AND mm.user_id = app_uid()
    ))
    OR app_role() = 'admin'
  );

-- REPLY_ITEMS: follows message isolation
CREATE POLICY reply_items_isolation ON reply_items FOR SELECT
  USING (
    app_role() = 'admin'
    OR EXISTS (
      SELECT 1 FROM messages m
      JOIN request_recipients rr ON rr.id = m.recipient_id
      JOIN requests r ON r.id = rr.request_id
      WHERE m.id = reply_items.message_id AND r.user_id = app_uid()
    )
    OR EXISTS (
      SELECT 1 FROM messages m
      JOIN request_recipients rr ON rr.id = m.recipient_id
      JOIN merchant_members mm ON mm.merchant_id = rr.merchant_id
      WHERE m.id = reply_items.message_id AND mm.user_id = app_uid()
    )
  );

-- CONSENTS, PUSH_SUBSCRIPTIONS, REPORTS, NOTIFICATION_JOBS, AUDIT_LOG
CREATE POLICY consents_self ON consents FOR ALL USING (user_id = app_uid() OR app_role() = 'admin');
CREATE POLICY push_subs_self ON push_subscriptions FOR ALL USING (user_id = app_uid() OR app_role() = 'admin');
CREATE POLICY merchant_channels_isolation ON merchant_channels FOR ALL
  USING (
    app_role() = 'admin'
    OR EXISTS (SELECT 1 FROM merchant_members mm WHERE mm.merchant_id = merchant_channels.merchant_id AND mm.user_id = app_uid())
  );
CREATE POLICY reports_isolation ON reports FOR ALL USING (reporter_id = app_uid() OR app_role() = 'admin');
CREATE POLICY notification_jobs_admin_or_merchant ON notification_jobs FOR SELECT
  USING (
    app_role() = 'admin'
    OR EXISTS (
      SELECT 1 FROM request_recipients rr
      JOIN merchant_members mm ON mm.merchant_id = rr.merchant_id
      WHERE rr.id = notification_jobs.recipient_id AND mm.user_id = app_uid()
    )
  );
CREATE POLICY audit_log_admin_only ON audit_log FOR SELECT USING (app_role() = 'admin');
CREATE POLICY attachments_isolation ON attachments FOR SELECT
  USING (
    app_role() = 'admin'
    OR EXISTS (SELECT 1 FROM requests r WHERE r.id = attachments.request_id AND r.user_id = app_uid())
  );
