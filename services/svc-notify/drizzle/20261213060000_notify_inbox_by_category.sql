-- svc-notify: the whole database as of 49 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE FUNCTION notify.append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'notify.append_only' USING ERRCODE = '23514';
END $$;

CREATE FUNCTION notify.guest_erasure_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'Guest erasure evidence is immutable' USING ERRCODE = '23514'; END $$;

CREATE FUNCTION notify.guest_notification_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE erasing boolean;
BEGIN
  erasing := OLD.erased_at IS NULL AND NEW.erased_at IS NOT NULL AND NEW.payload IS NULL
    AND EXISTS (SELECT 1 FROM notify.guest_erased_submissions WHERE submission_id = OLD.submission_id);
  IF TG_OP = 'DELETE' OR OLD.id IS DISTINCT FROM NEW.id
    OR OLD.business_key IS DISTINCT FROM NEW.business_key
    OR OLD.fingerprint IS DISTINCT FROM NEW.fingerprint
    OR OLD.submission_id IS DISTINCT FROM NEW.submission_id
    OR (OLD.payload IS DISTINCT FROM NEW.payload AND NOT erasing)
    OR (OLD.erased_at IS DISTINCT FROM NEW.erased_at AND NOT erasing)
    OR OLD.created_at IS DISTINCT FROM NEW.created_at
    OR (OLD.attempted_at IS NOT NULL AND OLD.attempted_at IS DISTINCT FROM NEW.attempted_at)
    OR (OLD.attempted_at IS NOT NULL AND OLD.claim_token IS DISTINCT FROM NEW.claim_token)
    OR ((OLD.status IN ('accepted','unresolved') OR OLD.status = 'refused' AND OLD.attempted_at IS NOT NULL) AND
      ROW(OLD.status,OLD.code,OLD.attempted_at,OLD.accepted_at,OLD.claim_token,OLD.lease_until)
      IS DISTINCT FROM ROW(NEW.status,NEW.code,NEW.attempted_at,NEW.accepted_at,NEW.claim_token,NEW.lease_until))
    OR ((OLD.status IN ('accepted','unresolved') OR OLD.status = 'refused' AND OLD.attempted_at IS NOT NULL)
      AND OLD.reference IS DISTINCT FROM NEW.reference AND NOT erasing)
  THEN RAISE EXCEPTION 'Guest notification original request and terminal outcome are immutable' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION notify.notice_components_known() RETURNS trigger
    LANGUAGE plpgsql
    AS $_$
BEGIN
  IF cardinality(NEW.components) > 0 AND EXISTS (
    SELECT 1 FROM unnest(NEW.components) AS named(id)
    WHERE named.id NOT IN ('api', 'webhooks', 'console')
      AND NOT (NEW.kind = 'maintenance' AND named.id ~ '^market-[a-z0-9]{1,15}-[a-z0-9]{1,15}$')
      AND NOT EXISTS (
        SELECT 1 FROM notify.status_page p, jsonb_array_elements(p.components) AS c
        WHERE c ->> 'id' = named.id
      )
  ) THEN
    RAISE EXCEPTION 'notify.notice_component_unknown' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $_$;

CREATE FUNCTION notify.notice_published_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.status = 'published' THEN
    RAISE EXCEPTION 'notify.notice_published_immutable' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'published' THEN
    IF OLD.id IS DISTINCT FROM NEW.id
      OR OLD.kind IS DISTINCT FROM NEW.kind
      OR OLD.title IS DISTINCT FROM NEW.title
      OR OLD.body IS DISTINCT FROM NEW.body
      OR OLD.published_at IS DISTINCT FROM NEW.published_at
      OR OLD.author_id IS DISTINCT FROM NEW.author_id
      OR OLD.version IS DISTINCT FROM NEW.version
      OR OLD.client_request_id IS DISTINCT FROM NEW.client_request_id
      OR OLD.created_at IS DISTINCT FROM NEW.created_at
      OR OLD.status IS DISTINCT FROM NEW.status
      OR OLD.impact IS DISTINCT FROM NEW.impact
      OR OLD.components IS DISTINCT FROM NEW.components
      OR OLD.parent_id IS DISTINCT FROM NEW.parent_id
      OR OLD.resolves IS DISTINCT FROM NEW.resolves
      OR OLD.changelog IS DISTINCT FROM NEW.changelog
      OR OLD.asset IS DISTINCT FROM NEW.asset
      OR OLD.network IS DISTINCT FROM NEW.network
      OR OLD.phase IS DISTINCT FROM NEW.phase
      OR OLD.reminder_offsets IS DISTINCT FROM NEW.reminder_offsets
      OR OLD.category IS DISTINCT FROM NEW.category
      OR OLD.audience IS DISTINCT FROM NEW.audience
      OR OLD.translations IS DISTINCT FROM NEW.translations
      OR (OLD.kind = 'fee_change' AND OLD.starts_at IS DISTINCT FROM NEW.starts_at)
    THEN
      RAISE EXCEPTION 'notify.notice_published_immutable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;

CREATE FUNCTION notify.recipient_release_audit_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'notify.recipient_release_audit_immutable' USING ERRCODE = '23514';
END $$;

CREATE FUNCTION notify.security_check_readings_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;

CREATE FUNCTION notify.status_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;

CREATE TABLE notify.alert_fires (
    alert_id uuid NOT NULL,
    seq integer NOT NULL,
    user_id text NOT NULL,
    market_id text NOT NULL,
    condition text NOT NULL,
    target_price text NOT NULL,
    mark_price text NOT NULL,
    fired_at timestamp with time zone NOT NULL,
    notification_id text
);

CREATE TABLE notify.alert_owner_values (
    id bigint NOT NULL,
    key text NOT NULL,
    plan text,
    value integer,
    old_value integer,
    operator_id text NOT NULL,
    reason text NOT NULL,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT alert_owner_values_check CHECK (((key = 'priceQuota'::text) = (plan IS NOT NULL))),
    CONSTRAINT alert_owner_values_key_check CHECK ((key = ANY (ARRAY['priceQuota'::text, 'triggerLogDays'::text]))),
    CONSTRAINT alert_owner_values_plan_check CHECK (((plan IS NULL) OR (plan ~ '^[a-z][a-z0-9-]{0,31}$'::text))),
    CONSTRAINT alert_owner_values_reason_check CHECK ((length(btrim(reason)) >= 12)),
    CONSTRAINT alert_owner_values_value_check CHECK (((value IS NULL) OR (value > 0)))
);

CREATE SEQUENCE notify.alert_owner_values_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE notify.alert_owner_values_id_seq OWNED BY notify.alert_owner_values.id;

CREATE TABLE notify.alert_triggers (
    alert_id uuid NOT NULL,
    user_id text NOT NULL,
    market_id text NOT NULL,
    condition text NOT NULL,
    target_price text NOT NULL,
    mark_price text NOT NULL,
    fired_at timestamp with time zone NOT NULL,
    notification_id text
);

CREATE TABLE notify.alert_webhook_deliveries (
    alert_id uuid NOT NULL,
    seq integer NOT NULL,
    user_id text NOT NULL,
    url text NOT NULL,
    body jsonb NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts jsonb DEFAULT '[]'::jsonb NOT NULL,
    next_attempt_at timestamp with time zone,
    lease_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT alert_webhook_deliveries_due_ck CHECK (((status = 'pending'::text) = (next_attempt_at IS NOT NULL))),
    CONSTRAINT alert_webhook_deliveries_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'delivered'::text, 'failed'::text])))
);

CREATE TABLE notify.category_pref_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    category text NOT NULL,
    channel text NOT NULL,
    enabled boolean NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE notify.category_prefs (
    user_id text NOT NULL,
    category text NOT NULL,
    channel text NOT NULL,
    enabled boolean NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT category_prefs_category_ck CHECK ((category = ANY (ARRAY['orders'::text, 'price_alerts'::text, 'promotions'::text, 'news'::text, 'status'::text]))),
    CONSTRAINT category_prefs_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text, 'in_app'::text])))
);

CREATE TABLE notify.channel_mutes (
    user_id text NOT NULL,
    channel text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT channel_mutes_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text])))
);

CREATE TABLE notify.channel_settings (
    channel text NOT NULL,
    enabled boolean NOT NULL,
    adapter text,
    version integer NOT NULL,
    updated_by text NOT NULL,
    approval_id text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT channel_settings_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text]))),
    CONSTRAINT channel_settings_version_ck CHECK ((version >= 1))
);

CREATE TABLE notify.channel_settings_history (
    channel text NOT NULL,
    version integer NOT NULL,
    enabled boolean NOT NULL,
    adapter text,
    changed_by text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT channel_settings_history_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text])))
);

CREATE TABLE notify.channel_targets (
    user_id text NOT NULL,
    channel text NOT NULL,
    address text NOT NULL,
    locale text DEFAULT 'en'::text NOT NULL,
    verified_at timestamp with time zone,
    verify_token_hash text,
    verify_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT channel_targets_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text]))),
    CONSTRAINT channel_targets_verify_ck CHECK (((verify_token_hash IS NULL) = (verify_expires_at IS NULL)))
);

CREATE TABLE notify.contact_policy_versions (
    version integer NOT NULL,
    official_domains text[] NOT NULL,
    never_ask_statement text NOT NULL,
    contact_channels text[] NOT NULL,
    sms_carries_links boolean NOT NULL,
    phishing_report text NOT NULL,
    author_id text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contact_policy_channels_ck CHECK (((cardinality(contact_channels) >= 1) AND (contact_channels <@ ARRAY['email'::text, 'sms'::text, 'push'::text, 'in_app'::text, 'phone'::text]))),
    CONSTRAINT contact_policy_copy_ck CHECK (((btrim(never_ask_statement) <> ''::text) AND (btrim(phishing_report) <> ''::text))),
    CONSTRAINT contact_policy_domains_ck CHECK (((cardinality(official_domains) >= 1) AND (cardinality(official_domains) <= 20))),
    CONSTRAINT contact_policy_version_ck CHECK ((version >= 1))
);

CREATE TABLE notify.deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    notification_id uuid NOT NULL,
    channel text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    attempted_at timestamp with time zone,
    accepted_at timestamp with time zone,
    refusal_code text,
    detail text,
    reference text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_until timestamp with time zone,
    CONSTRAINT deliveries_accepted_ck CHECK (((status = 'accepted'::text) = (accepted_at IS NOT NULL))),
    CONSTRAINT deliveries_channel_ck CHECK ((channel = ANY (ARRAY['inapp'::text, 'email'::text, 'push'::text, 'sms'::text]))),
    CONSTRAINT deliveries_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'refused'::text, 'failed'::text, 'abandoned'::text])))
);

CREATE TABLE notify.digest_holds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    notification_id uuid NOT NULL,
    channel text NOT NULL,
    hold_until timestamp with time zone NOT NULL,
    summary_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT digest_holds_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text])))
);

CREATE TABLE notify.digest_prefs (
    user_id text NOT NULL,
    mode text NOT NULL,
    quiet_start text,
    quiet_end text,
    quiet_zone text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT digest_prefs_mode_ck CHECK ((mode = ANY (ARRAY['immediate'::text, 'hourly'::text, 'daily'::text]))),
    CONSTRAINT digest_prefs_quiet_ck CHECK ((((quiet_start IS NULL) AND (quiet_end IS NULL) AND (quiet_zone IS NULL)) OR ((quiet_start IS NOT NULL) AND (quiet_end IS NOT NULL) AND (quiet_zone IS NOT NULL))))
);

CREATE TABLE notify.digest_summaries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    released_at timestamp with time zone NOT NULL,
    notice_ids jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE notify.guest_address_rate_windows (
    address_hash text NOT NULL,
    window_start bigint NOT NULL,
    attempts integer NOT NULL,
    CONSTRAINT guest_address_rate_windows_attempts_check CHECK ((attempts > 0))
);

CREATE TABLE notify.guest_erased_submissions (
    submission_id uuid NOT NULL,
    erased_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE notify.guest_erasure_requests (
    request_id uuid NOT NULL,
    submission_id uuid NOT NULL,
    result jsonb NOT NULL
);

CREATE TABLE notify.guest_notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_key text NOT NULL,
    fingerprint text NOT NULL,
    submission_id uuid NOT NULL,
    payload jsonb,
    erased_at timestamp with time zone,
    status text NOT NULL,
    code text,
    reference text,
    attempted_at timestamp with time zone,
    accepted_at timestamp with time zone,
    claim_token uuid,
    lease_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guest_notifications_business_key_check CHECK (((length(business_key) >= 1) AND (length(business_key) <= 200))),
    CONSTRAINT guest_notifications_check CHECK (((payload IS NULL) = (erased_at IS NOT NULL))),
    CONSTRAINT guest_notifications_check1 CHECK (((status = 'accepted'::text) = (accepted_at IS NOT NULL))),
    CONSTRAINT guest_notifications_check2 CHECK (((accepted_at IS NULL) OR (attempted_at IS NOT NULL))),
    CONSTRAINT guest_notifications_check3 CHECK (((status = 'accepted'::text) OR (reference IS NULL))),
    CONSTRAINT guest_notifications_check4 CHECK (((attempted_at IS NULL) = (claim_token IS NULL))),
    CONSTRAINT guest_notifications_check5 CHECK (((status = 'attempting'::text) = (lease_until IS NOT NULL))),
    CONSTRAINT guest_notifications_check6 CHECK (((status <> 'queued'::text) OR (attempted_at IS NULL))),
    CONSTRAINT guest_notifications_check7 CHECK (((status <> ALL (ARRAY['attempting'::text, 'unresolved'::text])) OR (attempted_at IS NOT NULL))),
    CONSTRAINT guest_notifications_check8 CHECK (((status <> ALL (ARRAY['refused'::text, 'unresolved'::text])) OR (code IS NOT NULL))),
    CONSTRAINT guest_notifications_check9 CHECK (((status <> ALL (ARRAY['queued'::text, 'attempting'::text, 'accepted'::text])) OR (code IS NULL))),
    CONSTRAINT guest_notifications_payload_check CHECK (((payload IS NULL) OR (jsonb_typeof(payload) = 'object'::text))),
    CONSTRAINT guest_notifications_reference_check CHECK (((reference IS NULL) OR (length(reference) <= 256))),
    CONSTRAINT guest_notifications_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'attempting'::text, 'accepted'::text, 'refused'::text, 'unresolved'::text])))
);

CREATE TABLE notify.guest_verification_erasures (
    producer text NOT NULL,
    guest_request_id uuid NOT NULL,
    erased_count integer NOT NULL,
    erased_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guest_verification_erasures_erased_count_check CHECK ((erased_count >= 0)),
    CONSTRAINT guest_verification_erasures_producer_check CHECK ((producer = 'svc-support'::text))
);

CREATE TABLE notify.guest_verification_rate_windows (
    address_hash text NOT NULL,
    window_start bigint NOT NULL,
    attempts integer NOT NULL,
    CONSTRAINT guest_verification_rate_windows_attempts_check CHECK ((attempts > 0))
);

CREATE TABLE notify.guest_verifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    producer text NOT NULL,
    business_key text NOT NULL,
    fingerprint text NOT NULL,
    guest_request_id uuid NOT NULL,
    recipient_email text,
    token_id text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    erased_at timestamp with time zone,
    status text NOT NULL,
    code text,
    reference text,
    attempted_at timestamp with time zone,
    accepted_at timestamp with time zone,
    claim_token uuid,
    lease_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT guest_verifications_business_key_check CHECK (((length(business_key) >= 1) AND (length(business_key) <= 200))),
    CONSTRAINT guest_verifications_check CHECK (((recipient_email IS NULL) = (erased_at IS NOT NULL))),
    CONSTRAINT guest_verifications_check1 CHECK (((status = 'accepted'::text) = (accepted_at IS NOT NULL))),
    CONSTRAINT guest_verifications_check2 CHECK (((accepted_at IS NULL) OR (attempted_at IS NOT NULL))),
    CONSTRAINT guest_verifications_check3 CHECK (((status = 'accepted'::text) OR (reference IS NULL))),
    CONSTRAINT guest_verifications_check4 CHECK (((attempted_at IS NULL) = (claim_token IS NULL))),
    CONSTRAINT guest_verifications_check5 CHECK (((status = 'attempting'::text) = (lease_until IS NOT NULL))),
    CONSTRAINT guest_verifications_check6 CHECK (((status <> 'queued'::text) OR (attempted_at IS NULL))),
    CONSTRAINT guest_verifications_check7 CHECK (((status <> ALL (ARRAY['attempting'::text, 'unresolved'::text])) OR (attempted_at IS NOT NULL))),
    CONSTRAINT guest_verifications_check8 CHECK (((status = ANY (ARRAY['refused'::text, 'unresolved'::text])) = (code IS NOT NULL))),
    CONSTRAINT guest_verifications_producer_check CHECK ((producer = 'svc-support'::text)),
    CONSTRAINT guest_verifications_recipient_email_check CHECK (((recipient_email IS NULL) OR (length(recipient_email) <= 320))),
    CONSTRAINT guest_verifications_reference_check CHECK (((reference IS NULL) OR (length(reference) <= 256))),
    CONSTRAINT guest_verifications_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'attempting'::text, 'accepted'::text, 'refused'::text, 'unresolved'::text]))),
    CONSTRAINT guest_verifications_token_id_check CHECK (((length(token_id) >= 8) AND (length(token_id) <= 128)))
);

CREATE TABLE notify.maintenance_moves (
    notice_id uuid NOT NULL,
    state text NOT NULL,
    moved_by text NOT NULL,
    reason text NOT NULL,
    moved_at timestamp with time zone NOT NULL,
    CONSTRAINT maintenance_moves_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT maintenance_moves_state_check CHECK ((state = ANY (ARRAY['verifying'::text, 'completed'::text, 'cancelled'::text])))
);

CREATE TABLE notify.maintenance_reminders (
    notice_id uuid NOT NULL,
    offset_minutes integer NOT NULL,
    due_at timestamp with time zone NOT NULL,
    claimed_until timestamp with time zone,
    sent_at timestamp with time zone,
    skipped text,
    CONSTRAINT maintenance_reminders_check CHECK (((sent_at IS NULL) OR (skipped IS NULL))),
    CONSTRAINT maintenance_reminders_offset_minutes_check CHECK (((offset_minutes >= 1) AND (offset_minutes <= 43200))),
    CONSTRAINT maintenance_reminders_skipped_check CHECK ((skipped = ANY (ARRAY['published_late'::text, 'in_progress'::text, 'verifying'::text, 'completed'::text, 'cancelled'::text])))
);

CREATE TABLE notify.message_templates (
    template_key text NOT NULL,
    version integer NOT NULL,
    subject text NOT NULL,
    body text NOT NULL,
    author_id text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT message_templates_copy_ck CHECK (((btrim(subject) <> ''::text) AND (btrim(body) <> ''::text))),
    CONSTRAINT message_templates_key_ck CHECK ((template_key = ANY (ARRAY['recovery_code'::text, 'verification_code'::text, 'login_code'::text, 'registration_code'::text, 'security_notice'::text, 'kyc_decision'::text])))
);

CREATE TABLE notify.nav_metric_counts (
    kind text NOT NULL,
    day date NOT NULL,
    count bigint DEFAULT 0 NOT NULL,
    CONSTRAINT nav_metric_counts_count_check CHECK ((count >= 0)),
    CONSTRAINT nav_metric_counts_kind_check CHECK ((kind = 'search_miss'::text))
);

CREATE TABLE notify.notice_approval_uses (
    approval_id text NOT NULL,
    notice_id uuid,
    publisher_id text NOT NULL,
    outcome text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT notice_approval_uses_outcome_ck CHECK ((outcome = ANY (ARRAY['published'::text, 'refused_same_operator'::text])))
);

CREATE TABLE notify.notices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    status text NOT NULL,
    published_at timestamp with time zone,
    starts_at timestamp with time zone,
    ends_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    author_id text NOT NULL,
    client_request_id text NOT NULL,
    publish_client_request_id text,
    approval_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    impact text,
    components text[] DEFAULT '{}'::text[] NOT NULL,
    parent_id uuid,
    resolves boolean DEFAULT false NOT NULL,
    changelog jsonb,
    asset text,
    network text,
    phase text,
    reminder_offsets integer[] DEFAULT '{}'::integer[] NOT NULL,
    category jsonb,
    audience text DEFAULT 'everyone'::text NOT NULL,
    translations jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT notices_audience_announcement_only CHECK (((audience = 'everyone'::text) OR (kind = 'announcement'::text))),
    CONSTRAINT notices_audience_check CHECK ((audience = ANY (ARRAY['everyone'::text, 'p2p-merchants'::text]))),
    CONSTRAINT notices_category_check CHECK (((category IS NULL) OR (jsonb_typeof(category) = 'object'::text))),
    CONSTRAINT notices_changelog_kind_ck CHECK (((changelog IS NULL) OR (kind = 'changelog'::text))),
    CONSTRAINT notices_components_ck CHECK (((cardinality(components) = 0) OR (array_to_string(components, ','::text) ~ '^[a-z][a-z0-9-]{1,39}(,[a-z][a-z0-9-]{1,39})*$'::text))),
    CONSTRAINT notices_fee_change_effective_ck CHECK (((kind <> 'fee_change'::text) OR ((starts_at IS NOT NULL) AND (ends_at IS NULL)))),
    CONSTRAINT notices_impact_ck CHECK (((impact IS NULL) OR (impact = ANY (ARRAY['none'::text, 'minor'::text, 'major'::text, 'critical'::text])))),
    CONSTRAINT notices_kind_ck CHECK ((kind = ANY (ARRAY['announcement'::text, 'maintenance'::text, 'incident'::text, 'changelog'::text, 'fee_change'::text]))),
    CONSTRAINT notices_phase_ck CHECK (((phase IS NULL) OR (phase = ANY (ARRAY['investigating'::text, 'identified'::text, 'update'::text, 'monitoring'::text, 'resolved'::text])))),
    CONSTRAINT notices_published_time_ck CHECK ((((status = 'draft'::text) AND (published_at IS NULL)) OR ((status = 'published'::text) AND (published_at IS NOT NULL)))),
    CONSTRAINT notices_scope_ck CHECK ((((asset IS NULL) = (network IS NULL)) AND ((asset IS NULL) OR (kind = ANY (ARRAY['incident'::text, 'maintenance'::text]))) AND ((phase IS NULL) OR ((kind = 'incident'::text) AND (asset IS NOT NULL) AND ((phase = 'resolved'::text) = resolves))))),
    CONSTRAINT notices_status_ck CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT notices_status_fields_ck CHECK ((((kind = 'incident'::text) OR ((impact IS NULL) AND (parent_id IS NULL) AND (resolves = false))) AND ((kind = ANY (ARRAY['incident'::text, 'maintenance'::text])) OR (cardinality(components) = 0)))),
    CONSTRAINT notices_translations_object_ck CHECK ((jsonb_typeof(translations) = 'object'::text))
);

CREATE TABLE notify.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    title_key text NOT NULL,
    body_key text NOT NULL,
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    href text,
    severity text DEFAULT 'info'::text NOT NULL,
    read_at timestamp with time zone,
    source_subject text NOT NULL,
    source_idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    inbox_hidden boolean DEFAULT false NOT NULL,
    CONSTRAINT notifications_severity_ck CHECK ((severity = ANY (ARRAY['info'::text, 'action'::text, 'critical'::text])))
);

CREATE TABLE notify.preference_commands (
    user_id text NOT NULL,
    procedure text NOT NULL,
    client_request_id text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE notify.price_alerts (
    id uuid NOT NULL,
    user_id text NOT NULL,
    market_id text NOT NULL,
    direction text NOT NULL,
    target_price text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    fired_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    kind text DEFAULT 'price'::text NOT NULL,
    condition text DEFAULT 'greater_than'::text NOT NULL,
    name text,
    message text,
    expires_at timestamp with time zone,
    last_side text,
    extra_conditions jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    frequency text DEFAULT 'once'::text NOT NULL,
    fire_count integer DEFAULT 0 NOT NULL,
    last_fired_at timestamp with time zone,
    stop_reason text,
    burst_started_at timestamp with time zone,
    burst_count integer DEFAULT 0 NOT NULL,
    source text DEFAULT 'mark'::text NOT NULL,
    channels jsonb,
    webhook_url text,
    market_kind text DEFAULT 'ours'::text NOT NULL,
    CONSTRAINT price_alerts_condition_ck CHECK ((condition = ANY (ARRAY['crossing'::text, 'crossing_up'::text, 'crossing_down'::text, 'greater_than'::text, 'less_than'::text]))),
    CONSTRAINT price_alerts_direction_ck CHECK ((direction = ANY (ARRAY['above'::text, 'below'::text]))),
    CONSTRAINT price_alerts_extra_conditions_ck CHECK ((jsonb_typeof(extra_conditions) = 'array'::text)),
    CONSTRAINT price_alerts_kind_ck CHECK ((kind = ANY (ARRAY['price'::text, 'funding'::text, 'liquidation_proximity'::text, 'whale'::text]))),
    CONSTRAINT price_alerts_last_side_ck CHECK (((last_side IS NULL) OR (last_side = ANY (ARRAY['below'::text, 'at_or_above'::text])))),
    CONSTRAINT price_alerts_market_kind_ck CHECK ((market_kind = ANY (ARRAY['ours'::text, 'venue'::text]))),
    CONSTRAINT price_alerts_source_ck CHECK ((source = ANY (ARRAY['mark'::text, 'bid'::text, 'ask'::text, 'last'::text]))),
    CONSTRAINT price_alerts_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'fired'::text, 'cancelled'::text, 'expired'::text, 'stopped'::text])))
);

CREATE TABLE notify.recipient_health (
    user_id text NOT NULL,
    channel text NOT NULL,
    address text NOT NULL,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    last_failure_at timestamp with time zone,
    last_failure_code text,
    quarantined_at timestamp with time zone,
    quarantine_reason text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT recipient_health_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text]))),
    CONSTRAINT recipient_health_quarantine_ck CHECK (((quarantined_at IS NULL) = (quarantine_reason IS NULL)))
);

CREATE TABLE notify.recipient_release_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    channel text NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    reason_id text NOT NULL,
    quarantine_reason text NOT NULL,
    released_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE notify.reconciliation_alert_feed (
    event_key text NOT NULL,
    alert_id uuid NOT NULL,
    sequence integer NOT NULL,
    kind text NOT NULL,
    team text,
    state text NOT NULL,
    actor text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reconciliation_alert_feed_kind_ck CHECK ((kind = ANY (ARRAY['opened'::text, 'acknowledged'::text, 'snoozed'::text, 'unsnoozed'::text, 'reopened'::text, 'resolved'::text, 'accepted'::text]))),
    CONSTRAINT reconciliation_alert_feed_sequence_ck CHECK ((sequence >= 1)),
    CONSTRAINT reconciliation_alert_feed_team_ck CHECK (((team IS NULL) OR (team = ANY (ARRAY['finance'::text, 'platform'::text]))))
);

CREATE TABLE notify.security_check_readings (
    check_id text NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    result text NOT NULL,
    source text NOT NULL,
    recorded_by text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT security_check_readings_check_id_check CHECK ((check_id ~ '^[a-z][a-z0-9-]{1,39}$'::text)),
    CONSTRAINT security_check_readings_result_check CHECK ((result = ANY (ARRAY['pass'::text, 'fail'::text]))),
    CONSTRAINT security_check_readings_source_check CHECK (((char_length(source) >= 1) AND (char_length(source) <= 500)))
);

CREATE TABLE notify.status_challenges_used (
    token_hash text NOT NULL,
    used_at timestamp with time zone NOT NULL
);

CREATE TABLE notify.status_deliveries (
    key text NOT NULL,
    subscriber_id uuid NOT NULL,
    event text NOT NULL,
    channel text NOT NULL,
    status text NOT NULL,
    refusal_code text,
    attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    claimed_until timestamp with time zone,
    CONSTRAINT status_deliveries_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT status_deliveries_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'webhook'::text]))),
    CONSTRAINT status_deliveries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'failed'::text, 'refused'::text])))
);

CREATE TABLE notify.status_incident_templates (
    id text NOT NULL,
    name text NOT NULL,
    group_name text,
    title text NOT NULL,
    body text NOT NULL,
    impact text,
    components text[] DEFAULT '{}'::text[] NOT NULL,
    defined_by text NOT NULL,
    defined_at timestamp with time zone NOT NULL,
    retired_by text,
    retired_at timestamp with time zone,
    CONSTRAINT status_incident_templates_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 8000))),
    CONSTRAINT status_incident_templates_check CHECK (((cardinality(components) = 0) OR (impact IS NOT NULL))),
    CONSTRAINT status_incident_templates_check1 CHECK (((retired_at IS NULL) = (retired_by IS NULL))),
    CONSTRAINT status_incident_templates_group_name_check CHECK (((group_name IS NULL) OR ((char_length(group_name) >= 1) AND (char_length(group_name) <= 80)))),
    CONSTRAINT status_incident_templates_id_check CHECK ((id ~ '^[a-z][a-z0-9-]{1,39}$'::text)),
    CONSTRAINT status_incident_templates_impact_check CHECK (((impact IS NULL) OR (impact = ANY (ARRAY['none'::text, 'minor'::text, 'major'::text, 'critical'::text])))),
    CONSTRAINT status_incident_templates_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 80))),
    CONSTRAINT status_incident_templates_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 200)))
);

CREATE TABLE notify.status_page (
    singleton boolean DEFAULT true NOT NULL,
    components jsonb DEFAULT '[]'::jsonb NOT NULL,
    component_cap integer,
    staleness_seconds integer,
    uptime_days integer,
    revision integer DEFAULT 0 NOT NULL,
    updated_by text,
    updated_at timestamp with time zone,
    challenge_bits integer,
    subscribe_rate_per_hour integer,
    notice_categories jsonb,
    CONSTRAINT status_page_challenge_bits_check CHECK (((challenge_bits IS NULL) OR ((challenge_bits >= 1) AND (challenge_bits <= 32)))),
    CONSTRAINT status_page_component_cap_check CHECK (((component_cap IS NULL) OR ((component_cap >= 1) AND (component_cap <= 100)))),
    CONSTRAINT status_page_components_check CHECK ((jsonb_typeof(components) = 'array'::text)),
    CONSTRAINT status_page_notice_categories_check CHECK (((notice_categories IS NULL) OR (jsonb_typeof(notice_categories) = 'array'::text))),
    CONSTRAINT status_page_revision_check CHECK ((revision >= 0)),
    CONSTRAINT status_page_singleton_check CHECK (singleton),
    CONSTRAINT status_page_staleness_seconds_check CHECK (((staleness_seconds IS NULL) OR ((staleness_seconds >= 1) AND (staleness_seconds <= 604800)))),
    CONSTRAINT status_page_subscribe_rate_per_hour_check CHECK (((subscribe_rate_per_hour IS NULL) OR ((subscribe_rate_per_hour >= 1) AND (subscribe_rate_per_hour <= 1000)))),
    CONSTRAINT status_page_uptime_days_check CHECK (((uptime_days IS NULL) OR ((uptime_days >= 1) AND (uptime_days <= 90))))
);

CREATE TABLE notify.status_page_log (
    key text NOT NULL,
    fingerprint text NOT NULL,
    revision_after integer NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    set_by text NOT NULL,
    reason text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT status_page_log_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT status_page_log_revision_after_check CHECK ((revision_after >= 1))
);

CREATE TABLE notify.status_postmortem_approval_uses (
    approval_id text NOT NULL,
    incident_id uuid NOT NULL,
    publisher_id text NOT NULL,
    outcome text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT status_postmortem_approval_uses_outcome_check CHECK ((outcome = ANY (ARRAY['published'::text, 'refused_same_operator'::text, 'refused_action'::text])))
);

CREATE TABLE notify.status_postmortems (
    incident_id uuid NOT NULL,
    body text NOT NULL,
    version integer NOT NULL,
    status text NOT NULL,
    written_by text NOT NULL,
    written_at timestamp with time zone NOT NULL,
    approval_id text,
    published_by text,
    published_at timestamp with time zone,
    CONSTRAINT status_postmortems_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 20000))),
    CONSTRAINT status_postmortems_check CHECK (((status = 'published'::text) = ((published_at IS NOT NULL) AND (approval_id IS NOT NULL) AND (published_by IS NOT NULL)))),
    CONSTRAINT status_postmortems_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT status_postmortems_version_check CHECK ((version >= 1))
);

CREATE TABLE notify.status_readings (
    component_id text NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    state text NOT NULL,
    source text NOT NULL,
    recorded_by text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT status_readings_component_id_check CHECK ((component_id ~ '^[a-z][a-z0-9-]{1,39}$'::text)),
    CONSTRAINT status_readings_source_check CHECK (((char_length(source) >= 1) AND (char_length(source) <= 80))),
    CONSTRAINT status_readings_state_check CHECK ((state = ANY (ARRAY['operational'::text, 'degraded'::text, 'partial_outage'::text, 'major_outage'::text, 'maintenance'::text])))
);

CREATE TABLE notify.status_subscribe_requests (
    email text NOT NULL,
    requested_at timestamp with time zone NOT NULL
);

CREATE TABLE notify.status_subscribers (
    id uuid NOT NULL,
    email text NOT NULL,
    state text NOT NULL,
    component_ids jsonb,
    webhook_url text,
    revision integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    source text,
    CONSTRAINT status_subscribers_component_ids_check CHECK (((component_ids IS NULL) OR (jsonb_typeof(component_ids) = 'array'::text))),
    CONSTRAINT status_subscribers_email_check CHECK (((char_length(email) >= 3) AND (char_length(email) <= 254))),
    CONSTRAINT status_subscribers_revision_check CHECK ((revision >= 1)),
    CONSTRAINT status_subscribers_source_check CHECK (((source IS NULL) OR (source ~ '^[a-z0-9][a-z0-9-]{0,39}$'::text))),
    CONSTRAINT status_subscribers_state_check CHECK ((state = ANY (ARRAY['unconfirmed'::text, 'active'::text, 'unsubscribed'::text]))),
    CONSTRAINT status_subscribers_webhook_url_check CHECK (((webhook_url IS NULL) OR ((webhook_url ~~ 'https://%'::text) AND (char_length(webhook_url) <= 500))))
);

CREATE TABLE notify.system_notice_reads (
    notice_id uuid NOT NULL,
    user_id text NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE notify.system_notices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    title_key text NOT NULL,
    body_key text NOT NULL,
    params jsonb DEFAULT '{}'::jsonb NOT NULL,
    href text,
    severity text DEFAULT 'info'::text NOT NULL,
    source_subject text NOT NULL,
    source_idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT system_notices_severity_ck CHECK ((severity = ANY (ARRAY['info'::text, 'action'::text, 'critical'::text])))
);

CREATE TABLE notify.target_rate_windows (
    user_id text NOT NULL,
    channel text NOT NULL,
    op text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    hit_count integer DEFAULT 0 NOT NULL,
    CONSTRAINT target_rate_windows_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text]))),
    CONSTRAINT target_rate_windows_hit_count_ck CHECK ((hit_count >= 0)),
    CONSTRAINT target_rate_windows_op_ck CHECK ((op = ANY (ARRAY['register'::text, 'verify'::text])))
);

CREATE TABLE notify.telegram_alerts (
    user_id text NOT NULL,
    alert_key text NOT NULL,
    text text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    sent_at timestamp with time zone
);

CREATE TABLE notify.telegram_link_codes (
    user_id text NOT NULL,
    digest text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT telegram_link_codes_digest_ck CHECK ((digest ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE notify.telegram_links (
    user_id text NOT NULL,
    chat_id text NOT NULL,
    linked_at timestamp with time zone NOT NULL,
    chat_handle text
);

CREATE TABLE notify.telegram_marks (
    user_id text NOT NULL,
    mark text NOT NULL,
    episode integer DEFAULT 0 NOT NULL,
    armed boolean DEFAULT true NOT NULL
);

CREATE TABLE notify.telegram_targets (
    user_id text NOT NULL,
    profit_target text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT telegram_targets_decimal_ck CHECK ((profit_target ~ '^[0-9]+(\.[0-9]+)?$'::text))
);

CREATE TABLE notify.topic_prefs (
    user_id text NOT NULL,
    topic text NOT NULL,
    channel text NOT NULL,
    enabled boolean NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT topic_prefs_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'push'::text, 'sms'::text]))),
    CONSTRAINT topic_prefs_topic_ck CHECK ((topic = ANY (ARRAY['trade'::text, 'p2p'::text, 'identity'::text, 'bank'::text, 'token'::text, 'agents'::text])))
);

CREATE TABLE notify.watchlist_alerts (
    id uuid NOT NULL,
    user_id text NOT NULL,
    list_id text NOT NULL,
    list_name text NOT NULL,
    condition text NOT NULL,
    direction text NOT NULL,
    target_price text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    markets jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_sync_at timestamp with time zone,
    last_sync_code text,
    CONSTRAINT watchlist_alerts_direction_ck CHECK ((direction = ANY (ARRAY['above'::text, 'below'::text]))),
    CONSTRAINT watchlist_alerts_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'stopped'::text])))
);

ALTER TABLE ONLY notify.alert_owner_values ALTER COLUMN id SET DEFAULT nextval('notify.alert_owner_values_id_seq'::regclass);

ALTER TABLE ONLY notify.alert_fires
    ADD CONSTRAINT alert_fires_pkey PRIMARY KEY (alert_id, seq);

ALTER TABLE ONLY notify.alert_owner_values
    ADD CONSTRAINT alert_owner_values_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.alert_owner_values
    ADD CONSTRAINT alert_owner_values_client_request_id_key UNIQUE (client_request_id);

ALTER TABLE ONLY notify.alert_triggers
    ADD CONSTRAINT alert_triggers_pkey PRIMARY KEY (alert_id);

ALTER TABLE ONLY notify.alert_webhook_deliveries
    ADD CONSTRAINT alert_webhook_deliveries_pkey PRIMARY KEY (alert_id, seq);

ALTER TABLE ONLY notify.category_pref_history
    ADD CONSTRAINT category_pref_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.category_prefs
    ADD CONSTRAINT category_prefs_pk PRIMARY KEY (user_id, category, channel);

ALTER TABLE ONLY notify.channel_mutes
    ADD CONSTRAINT channel_mutes_pk PRIMARY KEY (user_id, channel);

ALTER TABLE ONLY notify.channel_settings_history
    ADD CONSTRAINT channel_settings_history_pkey PRIMARY KEY (channel, version);

ALTER TABLE ONLY notify.channel_settings
    ADD CONSTRAINT channel_settings_pkey PRIMARY KEY (channel);

ALTER TABLE ONLY notify.channel_targets
    ADD CONSTRAINT channel_targets_pk PRIMARY KEY (user_id, channel);

ALTER TABLE ONLY notify.contact_policy_versions
    ADD CONSTRAINT contact_policy_versions_pkey PRIMARY KEY (version);

ALTER TABLE ONLY notify.deliveries
    ADD CONSTRAINT deliveries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.digest_holds
    ADD CONSTRAINT digest_holds_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.digest_holds
    ADD CONSTRAINT digest_holds_once UNIQUE (notification_id, channel);

ALTER TABLE ONLY notify.digest_prefs
    ADD CONSTRAINT digest_prefs_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY notify.digest_summaries
    ADD CONSTRAINT digest_summaries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.guest_address_rate_windows
    ADD CONSTRAINT guest_address_rate_windows_pkey PRIMARY KEY (address_hash, window_start);

ALTER TABLE ONLY notify.guest_erased_submissions
    ADD CONSTRAINT guest_erased_submissions_pkey PRIMARY KEY (submission_id);

ALTER TABLE ONLY notify.guest_erasure_requests
    ADD CONSTRAINT guest_erasure_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY notify.guest_notifications
    ADD CONSTRAINT guest_notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.guest_notifications
    ADD CONSTRAINT guest_notifications_business_key_key UNIQUE (business_key);

ALTER TABLE ONLY notify.guest_verification_erasures
    ADD CONSTRAINT guest_verification_erasures_pkey PRIMARY KEY (producer, guest_request_id);

ALTER TABLE ONLY notify.guest_verification_rate_windows
    ADD CONSTRAINT guest_verification_rate_windows_pkey PRIMARY KEY (address_hash, window_start);

ALTER TABLE ONLY notify.guest_verifications
    ADD CONSTRAINT guest_verifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.guest_verifications
    ADD CONSTRAINT guest_verifications_producer_business_key_key UNIQUE (producer, business_key);

ALTER TABLE ONLY notify.maintenance_moves
    ADD CONSTRAINT maintenance_moves_pkey PRIMARY KEY (notice_id, state);

ALTER TABLE ONLY notify.maintenance_reminders
    ADD CONSTRAINT maintenance_reminders_pkey PRIMARY KEY (notice_id, offset_minutes);

ALTER TABLE ONLY notify.message_templates
    ADD CONSTRAINT message_templates_pkey PRIMARY KEY (template_key, version);

ALTER TABLE ONLY notify.nav_metric_counts
    ADD CONSTRAINT nav_metric_counts_pkey PRIMARY KEY (kind, day);

ALTER TABLE ONLY notify.notice_approval_uses
    ADD CONSTRAINT notice_approval_uses_pkey PRIMARY KEY (approval_id);

ALTER TABLE ONLY notify.notices
    ADD CONSTRAINT notices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.notices
    ADD CONSTRAINT notices_draft_request_uq UNIQUE (author_id, client_request_id);

ALTER TABLE ONLY notify.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.preference_commands
    ADD CONSTRAINT preference_commands_pk PRIMARY KEY (user_id, procedure, client_request_id);

ALTER TABLE ONLY notify.price_alerts
    ADD CONSTRAINT price_alerts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.recipient_health
    ADD CONSTRAINT recipient_health_pkey PRIMARY KEY (user_id, channel);

ALTER TABLE ONLY notify.recipient_release_audit
    ADD CONSTRAINT recipient_release_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.recipient_release_audit
    ADD CONSTRAINT recipient_release_audit_key_uq UNIQUE (user_id, channel, reason_id);

ALTER TABLE ONLY notify.reconciliation_alert_feed
    ADD CONSTRAINT reconciliation_alert_feed_pkey PRIMARY KEY (event_key);

ALTER TABLE ONLY notify.reconciliation_alert_feed
    ADD CONSTRAINT reconciliation_alert_feed_alert_sequence_uq UNIQUE (alert_id, sequence);

ALTER TABLE ONLY notify.security_check_readings
    ADD CONSTRAINT security_check_readings_pkey PRIMARY KEY (check_id, observed_at);

ALTER TABLE ONLY notify.status_challenges_used
    ADD CONSTRAINT status_challenges_used_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY notify.status_deliveries
    ADD CONSTRAINT status_deliveries_pkey PRIMARY KEY (key);

ALTER TABLE ONLY notify.status_incident_templates
    ADD CONSTRAINT status_incident_templates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.status_page_log
    ADD CONSTRAINT status_page_log_pkey PRIMARY KEY (key);

ALTER TABLE ONLY notify.status_page_log
    ADD CONSTRAINT status_page_log_revision_after_key UNIQUE (revision_after);

ALTER TABLE ONLY notify.status_page
    ADD CONSTRAINT status_page_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY notify.status_postmortem_approval_uses
    ADD CONSTRAINT status_postmortem_approval_uses_pkey PRIMARY KEY (approval_id);

ALTER TABLE ONLY notify.status_postmortems
    ADD CONSTRAINT status_postmortems_pkey PRIMARY KEY (incident_id);

ALTER TABLE ONLY notify.status_postmortems
    ADD CONSTRAINT status_postmortems_approval_id_key UNIQUE (approval_id);

ALTER TABLE ONLY notify.status_readings
    ADD CONSTRAINT status_readings_pkey PRIMARY KEY (component_id, observed_at);

ALTER TABLE ONLY notify.status_subscribers
    ADD CONSTRAINT status_subscribers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.status_subscribers
    ADD CONSTRAINT status_subscribers_email_key UNIQUE (email);

ALTER TABLE ONLY notify.system_notice_reads
    ADD CONSTRAINT system_notice_reads_pkey PRIMARY KEY (notice_id, user_id);

ALTER TABLE ONLY notify.system_notices
    ADD CONSTRAINT system_notices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY notify.system_notices
    ADD CONSTRAINT system_notices_source_uq UNIQUE (source_subject, source_idempotency_key);

ALTER TABLE ONLY notify.target_rate_windows
    ADD CONSTRAINT target_rate_windows_pk PRIMARY KEY (user_id, channel, op);

ALTER TABLE ONLY notify.telegram_alerts
    ADD CONSTRAINT telegram_alerts_pkey PRIMARY KEY (user_id, alert_key);

ALTER TABLE ONLY notify.telegram_link_codes
    ADD CONSTRAINT telegram_link_codes_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY notify.telegram_links
    ADD CONSTRAINT telegram_links_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY notify.telegram_links
    ADD CONSTRAINT telegram_links_chat_id_key UNIQUE (chat_id);

ALTER TABLE ONLY notify.telegram_marks
    ADD CONSTRAINT telegram_marks_pkey PRIMARY KEY (user_id, mark);

ALTER TABLE ONLY notify.telegram_targets
    ADD CONSTRAINT telegram_targets_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY notify.topic_prefs
    ADD CONSTRAINT topic_prefs_pk PRIMARY KEY (user_id, topic, channel);

ALTER TABLE ONLY notify.watchlist_alerts
    ADD CONSTRAINT watchlist_alerts_pkey PRIMARY KEY (id);

CREATE INDEX alert_fires_user_fired_idx ON notify.alert_fires USING btree (user_id, fired_at DESC);

CREATE INDEX alert_fires_fired_idx ON notify.alert_fires USING btree (fired_at);

CREATE INDEX alert_owner_values_slot_idx ON notify.alert_owner_values USING btree (key, COALESCE(plan, ''::text), id DESC);

CREATE INDEX alert_triggers_user_fired_idx ON notify.alert_triggers USING btree (user_id, fired_at DESC);

CREATE INDEX alert_triggers_fired_idx ON notify.alert_triggers USING btree (fired_at);

CREATE INDEX alert_webhook_deliveries_due_idx ON notify.alert_webhook_deliveries USING btree (next_attempt_at) WHERE (status = 'pending'::text);

CREATE INDEX alert_webhook_deliveries_user_idx ON notify.alert_webhook_deliveries USING btree (user_id, created_at DESC);

CREATE INDEX category_pref_history_user_idx ON notify.category_pref_history USING btree (user_id, changed_at);

CREATE INDEX channel_mutes_user_idx ON notify.channel_mutes USING btree (user_id);

CREATE UNIQUE INDEX channel_settings_history_approval_uq ON notify.channel_settings_history USING btree (approval_id);

CREATE INDEX channel_targets_verified_idx ON notify.channel_targets USING btree (user_id) WHERE (verified_at IS NOT NULL);

CREATE UNIQUE INDEX contact_policy_versions_approval_uq ON notify.contact_policy_versions USING btree (approval_id);

CREATE UNIQUE INDEX deliveries_notification_channel_idx ON notify.deliveries USING btree (notification_id, channel);

CREATE INDEX deliveries_status_idx ON notify.deliveries USING btree (status, channel) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text]));

CREATE INDEX deliveries_lease_idx ON notify.deliveries USING btree (lease_until) WHERE ((status = 'pending'::text) AND (lease_until IS NOT NULL));

CREATE INDEX digest_holds_due_idx ON notify.digest_holds USING btree (user_id, hold_until) WHERE (summary_id IS NULL);

CREATE INDEX guest_notifications_submission_idx ON notify.guest_notifications USING btree (submission_id);

CREATE INDEX guest_verifications_request_idx ON notify.guest_verifications USING btree (producer, guest_request_id);

CREATE INDEX maintenance_reminders_due ON notify.maintenance_reminders USING btree (due_at) WHERE ((sent_at IS NULL) AND (skipped IS NULL));

CREATE UNIQUE INDEX message_templates_approval_uq ON notify.message_templates USING btree (approval_id);

CREATE UNIQUE INDEX notices_approval_uq ON notify.notices USING btree (approval_id) WHERE (approval_id IS NOT NULL);

CREATE UNIQUE INDEX notices_publish_request_uq ON notify.notices USING btree (author_id, publish_client_request_id) WHERE (publish_client_request_id IS NOT NULL);

CREATE INDEX notices_published_idx ON notify.notices USING btree (kind, published_at DESC) WHERE (status = 'published'::text);

CREATE INDEX notices_parent_idx ON notify.notices USING btree (parent_id) WHERE (parent_id IS NOT NULL);

CREATE INDEX notices_scope_idx ON notify.notices USING btree (asset, network) WHERE (asset IS NOT NULL);

CREATE UNIQUE INDEX notifications_source_dedupe_idx ON notify.notifications USING btree (user_id, source_subject, source_idempotency_key);

CREATE INDEX notifications_user_created_idx ON notify.notifications USING btree (user_id, created_at DESC);

CREATE INDEX price_alerts_user_created_idx ON notify.price_alerts USING btree (user_id, created_at DESC);

CREATE INDEX price_alerts_market_active_idx ON notify.price_alerts USING btree (market_id) WHERE (status = 'active'::text);

CREATE INDEX price_alerts_expiry_active_idx ON notify.price_alerts USING btree (expires_at) WHERE ((status = ANY (ARRAY['active'::text, 'stopped'::text])) AND (expires_at IS NOT NULL));

CREATE INDEX recipient_health_quarantined_idx ON notify.recipient_health USING btree (quarantined_at DESC) WHERE (quarantined_at IS NOT NULL);

CREATE INDEX reconciliation_alert_feed_alert_idx ON notify.reconciliation_alert_feed USING btree (alert_id, sequence);

CREATE INDEX status_deliveries_subscriber_idx ON notify.status_deliveries USING btree (subscriber_id);

CREATE INDEX status_deliveries_event_idx ON notify.status_deliveries USING btree (event);

CREATE INDEX status_readings_observed_idx ON notify.status_readings USING btree (observed_at);

CREATE INDEX status_subscribe_requests_idx ON notify.status_subscribe_requests USING btree (email, requested_at);

CREATE INDEX status_subscribers_state_idx ON notify.status_subscribers USING btree (state, created_at);

CREATE INDEX telegram_alerts_unsent_idx ON notify.telegram_alerts USING btree (created_at) WHERE (sent_at IS NULL);

CREATE INDEX telegram_link_codes_digest_idx ON notify.telegram_link_codes USING btree (digest);

CREATE INDEX watchlist_alerts_user_idx ON notify.watchlist_alerts USING btree (user_id, created_at DESC);

CREATE INDEX watchlist_alerts_active_idx ON notify.watchlist_alerts USING btree (created_at) WHERE (status = 'active'::text);

CREATE UNIQUE INDEX watchlist_alerts_one_follow_idx ON notify.watchlist_alerts USING btree (user_id, list_id, condition, target_price) WHERE (status = 'active'::text);

CREATE TRIGGER channel_settings_history_append_only BEFORE DELETE OR UPDATE ON notify.channel_settings_history FOR EACH ROW EXECUTE FUNCTION notify.append_only();

CREATE TRIGGER contact_policy_versions_append_only BEFORE DELETE OR UPDATE ON notify.contact_policy_versions FOR EACH ROW EXECUTE FUNCTION notify.append_only();

CREATE TRIGGER guest_erased_submission_immutable BEFORE DELETE OR UPDATE ON notify.guest_erased_submissions FOR EACH ROW EXECUTE FUNCTION notify.guest_erasure_immutable();

CREATE TRIGGER guest_erasure_request_immutable BEFORE DELETE OR UPDATE ON notify.guest_erasure_requests FOR EACH ROW EXECUTE FUNCTION notify.guest_erasure_immutable();

CREATE TRIGGER guest_notification_immutable BEFORE DELETE OR UPDATE ON notify.guest_notifications FOR EACH ROW EXECUTE FUNCTION notify.guest_notification_immutable();

CREATE TRIGGER message_templates_append_only BEFORE DELETE OR UPDATE ON notify.message_templates FOR EACH ROW EXECUTE FUNCTION notify.append_only();

CREATE TRIGGER notice_components_known BEFORE INSERT OR UPDATE OF components ON notify.notices FOR EACH ROW EXECUTE FUNCTION notify.notice_components_known();

CREATE TRIGGER notice_published_immutable BEFORE DELETE OR UPDATE ON notify.notices FOR EACH ROW EXECUTE FUNCTION notify.notice_published_immutable();

CREATE TRIGGER recipient_release_audit_immutable BEFORE DELETE OR UPDATE ON notify.recipient_release_audit FOR EACH ROW EXECUTE FUNCTION notify.recipient_release_audit_immutable();

CREATE TRIGGER security_check_readings_append_only BEFORE DELETE OR UPDATE ON notify.security_check_readings FOR EACH ROW EXECUTE FUNCTION notify.security_check_readings_append_only();

CREATE TRIGGER status_page_log_append_only BEFORE DELETE OR UPDATE ON notify.status_page_log FOR EACH ROW EXECUTE FUNCTION notify.status_append_only();

CREATE TRIGGER status_readings_append_only BEFORE DELETE OR UPDATE ON notify.status_readings FOR EACH ROW EXECUTE FUNCTION notify.status_append_only();

ALTER TABLE ONLY notify.deliveries
    ADD CONSTRAINT deliveries_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES notify.notifications(id) ON DELETE CASCADE;

ALTER TABLE ONLY notify.digest_holds
    ADD CONSTRAINT digest_holds_notification_id_fkey FOREIGN KEY (notification_id) REFERENCES notify.notifications(id) ON DELETE CASCADE;

ALTER TABLE ONLY notify.digest_holds
    ADD CONSTRAINT digest_holds_summary_id_fkey FOREIGN KEY (summary_id) REFERENCES notify.digest_summaries(id);

ALTER TABLE ONLY notify.notices
    ADD CONSTRAINT notices_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES notify.notices(id);

ALTER TABLE ONLY notify.system_notice_reads
    ADD CONSTRAINT system_notice_reads_notice_id_fkey FOREIGN KEY (notice_id) REFERENCES notify.system_notices(id) ON DELETE CASCADE;

ALTER TABLE ONLY notify.status_deliveries
    ADD CONSTRAINT status_deliveries_subscriber_id_fkey FOREIGN KEY (subscriber_id) REFERENCES notify.status_subscribers(id);

ALTER TABLE ONLY notify.maintenance_moves
    ADD CONSTRAINT maintenance_moves_notice_id_fkey FOREIGN KEY (notice_id) REFERENCES notify.notices(id);

ALTER TABLE ONLY notify.maintenance_reminders
    ADD CONSTRAINT maintenance_reminders_notice_id_fkey FOREIGN KEY (notice_id) REFERENCES notify.notices(id);
