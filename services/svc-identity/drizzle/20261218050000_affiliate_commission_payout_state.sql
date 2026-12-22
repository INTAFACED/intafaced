-- svc-identity: the whole database as of 156 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE identity.kyc_status AS ENUM (
    'pending',
    'approved',
    'rejected',
    'expired'
);

CREATE TYPE identity.kyc_tier AS ENUM (
    'none',
    'basic',
    'full',
    'institutional'
);

CREATE TYPE identity.user_status AS ENUM (
    'active',
    'frozen',
    'closed'
);

CREATE FUNCTION identity.api_keys_mode_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."mode" IS DISTINCT FROM OLD."mode" THEN
    RAISE EXCEPTION 'an API key''s environment is fixed when it is made' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION identity.clear_email_verified_on_email_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    NEW.email_verified_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION identity.consume_email_proofs_on_email_change() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE "identity"."email_confirmation_proofs"
    SET "consumed_at" = now()
    WHERE "user_id" = NEW.id AND "consumed_at" IS NULL;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION identity.founder_control_history_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'identity founder control history is immutable';
END;
$$;

CREATE FUNCTION identity.founder_invites_used_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'identity founder invite history is immutable';
END;
$$;

CREATE FUNCTION identity.staff_account_freezes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- A cascade from removing the user row is the account's erasure, not an edit of the record.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  -- The relay stamps published_at once; nothing else on the row ever changes.
  IF TG_OP = 'UPDATE' AND OLD."published_at" IS NULL AND NEW."published_at" IS NOT NULL
     AND (NEW."id", NEW."user_id", NEW."recorded_at") IS NOT DISTINCT FROM (OLD."id", OLD."user_id", OLD."recorded_at") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'identity.staff_account_freezes is append-only';
END
$$;

CREATE FUNCTION identity.sub_accounts_nickname_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."nickname" IS NOT NULL AND NEW."nickname" IS DISTINCT FROM OLD."nickname" THEN
    RAISE EXCEPTION 'sub-account nickname is immutable';
  END IF;
  IF NEW."kind" IS DISTINCT FROM OLD."kind" THEN
    RAISE EXCEPTION 'sub-account kind is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION identity.support_account_freezes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- A cascade from removing the user row is the account's erasure, not an edit of the record.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  -- The relay stamps published_at once; nothing else on the row ever changes.
  IF TG_OP = 'UPDATE' AND OLD."published_at" IS NULL AND NEW."published_at" IS NOT NULL
     AND (NEW."id", NEW."user_id", NEW."ticket_id", NEW."operator_id", NEW."reason", NEW."restriction_version",
          NEW."restriction_set", NEW."recorded_at")
         IS NOT DISTINCT FROM
         (OLD."id", OLD."user_id", OLD."ticket_id", OLD."operator_id", OLD."reason", OLD."restriction_version",
          OLD."restriction_set", OLD."recorded_at") THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'identity.support_account_freezes is append-only';
END
$$;

CREATE FUNCTION identity.support_withdrawal_freezes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  -- A cascade from removing the user or the lock row is the account's erasure, not an edit of the record.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'identity.support_withdrawal_freezes is append-only';
END
$$;

CREATE TABLE identity.account_appeal_events (
    id bigint NOT NULL,
    appeal_id uuid NOT NULL,
    status text NOT NULL,
    actor_id uuid,
    reason_code text,
    at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE identity.account_appeal_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE identity.account_appeal_events_id_seq OWNED BY identity.account_appeal_events.id;

CREATE TABLE identity.account_appeals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    restriction text NOT NULL,
    restriction_ref text NOT NULL,
    restricted_by uuid,
    restriction_approved_by uuid,
    client_request_id text NOT NULL,
    text text NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    decision_reason_code text,
    decided_by uuid,
    decided_at timestamp with time zone,
    version bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_appeals_decided_ck CHECK (((status = ANY (ARRAY['upheld'::text, 'lifted'::text])) = ((decided_at IS NOT NULL) AND (decided_by IS NOT NULL) AND (decision_reason_code IS NOT NULL)))),
    CONSTRAINT account_appeals_reason_code_ck CHECK (((decision_reason_code IS NULL) OR (decision_reason_code ~ '^[a-z][a-z0-9_]{1,63}$'::text))),
    CONSTRAINT account_appeals_restriction_ck CHECK ((restriction = ANY (ARRAY['trading_restricted'::text, 'staff_freeze'::text]))),
    CONSTRAINT account_appeals_status_ck CHECK ((status = ANY (ARRAY['submitted'::text, 'in_review'::text, 'upheld'::text, 'lifted'::text, 'withdrawn'::text]))),
    CONSTRAINT account_appeals_text_ck CHECK (((char_length(text) >= 1) AND (char_length(text) <= 2000)))
);

CREATE TABLE identity.account_closures (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    status text NOT NULL,
    requested_at timestamp with time zone NOT NULL,
    effective_at timestamp with time zone NOT NULL,
    finalized_at timestamp with time zone,
    blockers jsonb DEFAULT '[]'::jsonb NOT NULL,
    client_request_id text NOT NULL,
    CONSTRAINT account_closures_client_request_id_check CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 128))),
    CONSTRAINT account_closures_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'cancelled'::text, 'blocked'::text, 'closed'::text])))
);

CREATE TABLE identity.account_limit_events (
    audit_id uuid NOT NULL,
    request_id uuid NOT NULL,
    actor_id uuid,
    user_id uuid NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    stored boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.account_limit_overrides (
    user_id uuid NOT NULL,
    rail text NOT NULL,
    asset_id text NOT NULL,
    version bigint NOT NULL,
    per_tx text,
    rolling_24h text,
    expires_at timestamp with time zone NOT NULL,
    set_by uuid NOT NULL,
    approved_by uuid,
    approval_id text,
    set_at timestamp with time zone NOT NULL,
    reason text NOT NULL,
    cleared_by uuid,
    cleared_at timestamp with time zone,
    CONSTRAINT account_limit_overrides_approval_ck CHECK ((((approved_by IS NULL) = (approval_id IS NULL)) AND ((approved_by IS NULL) OR (approved_by <> set_by)))),
    CONSTRAINT account_limit_overrides_asset_id_check CHECK ((asset_id ~ '^[A-Z0-9]{1,16}$'::text)),
    CONSTRAINT account_limit_overrides_clear_ck CHECK (((cleared_by IS NULL) = (cleared_at IS NULL))),
    CONSTRAINT account_limit_overrides_expiry_ck CHECK ((expires_at > set_at)),
    CONSTRAINT account_limit_overrides_figure_ck CHECK (((per_tx IS NOT NULL) OR (rolling_24h IS NOT NULL))),
    CONSTRAINT account_limit_overrides_per_tx_check CHECK (((per_tx IS NULL) OR ((per_tx ~ '^(0|[1-9][0-9]{0,19})(\.[0-9]{1,18})?$'::text) AND (per_tx !~ '^0(\.0+)?$'::text)))),
    CONSTRAINT account_limit_overrides_rail_check CHECK ((rail = 'withdrawal'::text)),
    CONSTRAINT account_limit_overrides_reason_check CHECK (((char_length(reason) >= 12) AND (char_length(reason) <= 255))),
    CONSTRAINT account_limit_overrides_rolling_24h_check CHECK (((rolling_24h IS NULL) OR ((rolling_24h ~ '^(0|[1-9][0-9]{0,19})(\.[0-9]{1,18})?$'::text) AND (rolling_24h !~ '^0(\.0+)?$'::text)))),
    CONSTRAINT account_limit_overrides_version_check CHECK ((version >= 1))
);

CREATE TABLE identity.account_security_locks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    state text DEFAULT 'locked'::text NOT NULL,
    set_by text NOT NULL,
    set_by_user_id uuid NOT NULL,
    locked_at timestamp with time zone DEFAULT now() NOT NULL,
    unlock_requested_at timestamp with time zone,
    unlocks_at timestamp with time zone,
    ended_at timestamp with time zone,
    CONSTRAINT account_security_locks_check CHECK (((unlock_requested_at IS NULL) = (unlocks_at IS NULL))),
    CONSTRAINT account_security_locks_check1 CHECK (((unlocks_at IS NULL) OR (unlocks_at >= unlock_requested_at))),
    CONSTRAINT account_security_locks_set_by_check CHECK ((set_by = ANY (ARRAY['self'::text, 'support'::text]))),
    CONSTRAINT account_security_locks_state_check CHECK ((state = ANY (ARRAY['locked'::text, 'ended'::text])))
);

CREATE TABLE identity.account_self_freezes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    state text DEFAULT 'frozen'::text NOT NULL,
    reason text NOT NULL,
    since timestamp with time zone DEFAULT now() NOT NULL,
    lifted_at timestamp with time zone,
    published_at timestamp with time zone,
    lift_asked_at timestamp with time zone,
    password_renewed_at timestamp with time zone,
    CONSTRAINT account_self_freezes_reason_check CHECK ((reason = ANY (ARRAY['compromise'::text, 'temporary'::text, 'personal'::text]))),
    CONSTRAINT account_self_freezes_state_check CHECK ((state = ANY (ARRAY['frozen'::text, 'lifted'::text])))
);

CREATE TABLE identity.account_tier_assignments (
    user_id uuid NOT NULL,
    tier_id text NOT NULL,
    version bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_tier_assignments_tier_id_check CHECK ((tier_id ~ '^[a-z0-9][a-z0-9_-]{0,31}$'::text)),
    CONSTRAINT account_tier_assignments_version_check CHECK ((version > 0))
);

CREATE TABLE identity.action_approval_votes (
    approval_id text NOT NULL,
    approver_id text NOT NULL,
    approved_at timestamp with time zone NOT NULL,
    CONSTRAINT action_approval_votes_approver_id_check CHECK (((char_length(approver_id) >= 1) AND (char_length(approver_id) <= 128)))
);

CREATE TABLE identity.action_approvals (
    approval_id text NOT NULL,
    action_type text NOT NULL,
    target_service text NOT NULL,
    target_id text NOT NULL,
    expected_version text NOT NULL,
    payload_hash text NOT NULL,
    requester_id text NOT NULL,
    approver_id text,
    policy_version text NOT NULL,
    operation_id text NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    approved_at timestamp with time zone,
    consumed_at timestamp with time zone,
    kind text DEFAULT 'four_eyes'::text NOT NULL,
    session_id text,
    consumed_by_service text,
    consumed_by_principal text,
    consumed_request_id text,
    approvals_required integer,
    approvals_given integer DEFAULT 0 NOT NULL,
    policy_hash text,
    CONSTRAINT action_approvals_approver_ck CHECK ((((status = 'PENDING'::text) AND (approver_id IS NULL)) OR ((status <> 'PENDING'::text) AND (approver_id IS NOT NULL)) OR (status = ANY (ARRAY['EXPIRED'::text, 'REVOKED'::text, 'REJECTED'::text])))),
    CONSTRAINT action_approvals_consume_provenance_ck CHECK (((consumed_request_id IS NULL) OR ((status = 'CONSUMED'::text) AND (consumed_by_service IS NOT NULL) AND ((char_length(consumed_by_service) >= 1) AND (char_length(consumed_by_service) <= 64)) AND ((char_length(consumed_request_id) >= 1) AND (char_length(consumed_request_id) <= 128)) AND ((consumed_by_principal IS NULL) OR ((char_length(consumed_by_principal) >= 1) AND (char_length(consumed_by_principal) <= 128)))))),
    CONSTRAINT action_approvals_distinct_ck CHECK (((kind = 'same_person'::text) OR (approver_id IS NULL) OR (approver_id <> requester_id))),
    CONSTRAINT action_approvals_kind_ck CHECK ((kind = ANY (ARRAY['four_eyes'::text, 'same_person'::text]))),
    CONSTRAINT action_approvals_policy_ck CHECK ((((approvals_required IS NULL) AND (policy_hash IS NULL) AND (approvals_given = 0)) OR ((approvals_required IS NOT NULL) AND (policy_hash IS NOT NULL) AND ((approvals_required >= 1) AND (approvals_required <= 32)) AND (policy_hash ~ '^sha256:[0-9a-f]{64}$'::text) AND ((approvals_given >= 0) AND (approvals_given <= approvals_required)) AND (kind = 'four_eyes'::text)))),
    CONSTRAINT action_approvals_same_person_ck CHECK (((kind <> 'same_person'::text) OR ((session_id IS NOT NULL) AND (approver_id = requester_id)))),
    CONSTRAINT action_approvals_status_ck CHECK ((status = ANY (ARRAY['PENDING'::text, 'APPROVED'::text, 'CONSUMED'::text, 'REJECTED'::text, 'EXPIRED'::text, 'REVOKED'::text])))
);

CREATE TABLE identity.affiliate_commission_accruals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    fee_event_id text NOT NULL,
    beneficiary_id uuid NOT NULL,
    payer_id uuid NOT NULL,
    hop integer NOT NULL,
    rate text NOT NULL,
    fee_amount text NOT NULL,
    commission_amount text NOT NULL,
    asset text NOT NULL,
    accrued_at timestamp with time zone DEFAULT now() NOT NULL,
    source_module text DEFAULT 'identity'::text NOT NULL,
    payout_status text DEFAULT 'owed'::text NOT NULL,
    payout_reason text,
    payout_tx_id text,
    payout_attempts integer DEFAULT 0 NOT NULL,
    payout_next_attempt_at timestamp with time zone DEFAULT now(),
    CONSTRAINT affiliate_commission_accruals_hop_ck CHECK ((hop >= 0)),
    CONSTRAINT affiliate_commission_accruals_payout_ck CHECK ((((payout_status = 'owed'::text) AND (payout_tx_id IS NULL)) OR ((payout_status = 'held'::text) AND (payout_tx_id IS NULL) AND (payout_reason IS NOT NULL)) OR ((payout_status = 'paid'::text) AND (payout_tx_id IS NOT NULL) AND (payout_reason IS NULL)))),
    CONSTRAINT affiliate_commission_accruals_source_module_ck CHECK ((source_module ~ '^[a-z][a-z0-9_-]{0,31}$'::text))
);

CREATE TABLE identity.affiliate_freezes (
    beneficiary_id uuid NOT NULL,
    frozen_by uuid NOT NULL,
    reason text NOT NULL,
    frozen_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.affiliate_share_hits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    token uuid NOT NULL,
    surface text NOT NULL,
    session_key text NOT NULL,
    counted_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT affiliate_share_hits_session_ck CHECK ((session_key ~ '^[A-Za-z0-9_-]{16,64}$'::text)),
    CONSTRAINT affiliate_share_hits_surface_ck CHECK ((surface = ANY (ARRAY['promotion'::text, 'card'::text, 'token'::text, 'strategy'::text, 'receipt'::text])))
);

CREATE TABLE identity.affiliate_share_tokens (
    token uuid DEFAULT gen_random_uuid() NOT NULL,
    referrer_id uuid NOT NULL,
    hits integer DEFAULT 0 NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT affiliate_share_tokens_hits_ck CHECK ((hits >= 0))
);

CREATE TABLE identity.agent_key_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    user_id uuid NOT NULL,
    key_id uuid NOT NULL,
    action text NOT NULL,
    method text NOT NULL,
    path text NOT NULL,
    body_hash text NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_key_approvals_status_check CHECK ((status = 'waiting'::text))
);

CREATE TABLE identity.anti_phishing_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    session_id text NOT NULL,
    action text NOT NULL,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT anti_phishing_audit_action_check CHECK ((action = ANY (ARRAY['set'::text, 'cleared'::text])))
);

CREATE TABLE identity.anti_phishing_codes (
    user_id uuid NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    updated_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE identity.api_key_action_audit (
    audit_id uuid NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    action text NOT NULL,
    key_id uuid,
    scopes text[] DEFAULT '{}'::text[] NOT NULL,
    factor text NOT NULL,
    proof_id uuid,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT api_key_action_audit_factor_check CHECK ((factor = ANY (ARRAY['totp'::text, 'passkey'::text, 'proof'::text])))
);

CREATE TABLE identity.api_key_calls (
    request_id text NOT NULL,
    key_id uuid NOT NULL,
    method text NOT NULL,
    path text NOT NULL,
    status integer NOT NULL,
    outside_ip_list boolean NOT NULL,
    called_at timestamp with time zone NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    error_code text,
    CONSTRAINT api_key_calls_error_code_check CHECK (((error_code IS NULL) OR (error_code ~ '^[A-Za-z][A-Za-z0-9._-]{0,63}$'::text))),
    CONSTRAINT api_key_calls_status_check CHECK (((status >= 100) AND (status <= 599)))
);

CREATE TABLE identity.api_key_create_requests (
    user_id uuid NOT NULL,
    request_id text NOT NULL,
    key_id uuid NOT NULL,
    fingerprint text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT api_key_create_requests_fingerprint_check CHECK ((fingerprint ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT api_key_create_requests_request_id_check CHECK (((length(request_id) >= 8) AND (length(request_id) <= 200)))
);

CREATE TABLE identity.api_key_operator_revocations (
    key_id uuid NOT NULL,
    user_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    reason text NOT NULL,
    client_request_id text NOT NULL,
    revoked_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT api_key_operator_revocations_client_request_id_check CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 128))),
    CONSTRAINT api_key_operator_revocations_reason_check CHECK (((char_length(btrim(reason)) >= 1) AND (char_length(btrim(reason)) <= 500)))
);

CREATE TABLE identity.api_key_request_nonces (
    key_id uuid NOT NULL,
    nonce text NOT NULL,
    seen_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE identity.api_key_rotation_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    key_id uuid NOT NULL,
    overlap_seconds integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    replacement_key_id uuid,
    approved_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT api_key_rotation_requests_decided_ck CHECK ((((status = 'waiting'::text) AND (decided_at IS NULL) AND (replacement_key_id IS NULL)) OR ((status = 'approved'::text) AND (decided_at IS NOT NULL) AND (replacement_key_id IS NOT NULL)))),
    CONSTRAINT api_key_rotation_requests_overlap_ck CHECK ((overlap_seconds >= 0)),
    CONSTRAINT api_key_rotation_requests_status_ck CHECK ((status = ANY (ARRAY['waiting'::text, 'approved'::text])))
);

CREATE TABLE identity.api_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    key_hash text NOT NULL,
    key_prefix text NOT NULL,
    scopes text[] NOT NULL,
    domain_whitelist text[] DEFAULT '{}'::text[] NOT NULL,
    last_used_at timestamp with time zone,
    expires_at timestamp with time zone,
    revoked boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    mode text DEFAULT 'live'::text NOT NULL,
    ip_allowlist text[] DEFAULT '{}'::text[] NOT NULL,
    account_id uuid,
    product_scopes text[] DEFAULT '{}'::text[] NOT NULL,
    require_signature boolean DEFAULT false NOT NULL,
    require_non_empty_ip_allowlist boolean DEFAULT false NOT NULL,
    request_signing_secret text,
    revoked_at timestamp with time zone,
    revoked_cause text,
    revoke_reason text,
    rate_refill_per_minute_granted integer,
    kind text DEFAULT 'personal'::text NOT NULL,
    org_id uuid,
    rotated_from uuid,
    CONSTRAINT api_keys_kind_check CHECK ((kind = ANY (ARRAY['personal'::text, 'agent'::text]))),
    CONSTRAINT api_keys_mode_check CHECK ((mode = ANY (ARRAY['live'::text, 'sandbox'::text]))),
    CONSTRAINT api_keys_no_withdraw_ck CHECK ((NOT (scopes && ARRAY['trade:withdraw'::text, 'admin:treasury'::text, 'bank:card'::text, 'admin:read'::text, 'admin:write'::text, 'admin:compliance'::text, 'support:ops'::text, 'support:lookup'::text, 'market:ops'::text, 'campaigns:ops'::text, 'agents:execute'::text]))),
    CONSTRAINT api_keys_rate_refill_granted_ck CHECK (((rate_refill_per_minute_granted IS NULL) OR (rate_refill_per_minute_granted > 0))),
    CONSTRAINT api_keys_revoke_reason_ck CHECK (((revoke_reason IS NULL) OR (((char_length(btrim(revoke_reason)) >= 1) AND (char_length(btrim(revoke_reason)) <= 200)) AND (revoked_cause = 'owner'::text)))),
    CONSTRAINT api_keys_revoked_cause_ck CHECK (((revoked_cause IS NULL) OR (revoked_cause = ANY (ARRAY['owner'::text, 'delegate'::text, 'account_freeze'::text, 'operator'::text, 'account_closed'::text, 'support'::text, 'system'::text])))),
    CONSTRAINT api_keys_revoked_fields_ck CHECK ((revoked OR ((revoked_at IS NULL) AND (revoked_cause IS NULL) AND (revoke_reason IS NULL))))
);

CREATE TABLE identity.api_limit_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    key_id uuid NOT NULL,
    key_name text NOT NULL,
    actor_id uuid NOT NULL,
    decision text NOT NULL,
    asked_per_minute integer NOT NULL,
    previous_per_minute integer NOT NULL,
    granted_per_minute integer,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT api_limit_audit_decision_ck CHECK ((decision = ANY (ARRAY['granted'::text, 'granted_in_part'::text, 'refused'::text]))),
    CONSTRAINT api_limit_audit_granted_ck CHECK (((decision = 'refused'::text) = (granted_per_minute IS NULL)))
);

CREATE TABLE identity.api_limit_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    key_id uuid NOT NULL,
    request_id text NOT NULL,
    asked_per_minute integer NOT NULL,
    current_per_minute integer NOT NULL,
    spike_starts_on date,
    spike_ends_on date,
    note text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    granted_per_minute integer,
    reviewer_id uuid,
    review_reason text,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT api_limit_requests_asked_ck CHECK (((asked_per_minute > current_per_minute) AND (current_per_minute > 0))),
    CONSTRAINT api_limit_requests_granted_ck CHECK ((((status = ANY (ARRAY['granted'::text, 'granted_in_part'::text])) AND (granted_per_minute IS NOT NULL) AND (granted_per_minute <= asked_per_minute)) OR ((status = ANY (ARRAY['waiting'::text, 'refused'::text])) AND (granted_per_minute IS NULL)))),
    CONSTRAINT api_limit_requests_note_ck CHECK ((char_length(note) <= 500)),
    CONSTRAINT api_limit_requests_review_ck CHECK (((status = 'waiting'::text) = (reviewed_at IS NULL))),
    CONSTRAINT api_limit_requests_spike_ck CHECK ((((spike_starts_on IS NULL) AND (spike_ends_on IS NULL)) OR ((spike_starts_on IS NOT NULL) AND (spike_ends_on IS NOT NULL) AND (spike_starts_on <= spike_ends_on)))),
    CONSTRAINT api_limit_requests_status_ck CHECK ((status = ANY (ARRAY['waiting'::text, 'granted'::text, 'granted_in_part'::text, 'refused'::text])))
);

CREATE TABLE identity.api_version_defaults (
    user_id uuid NOT NULL,
    version text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT api_version_defaults_version_check CHECK ((version ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text))
);

CREATE TABLE identity.approval_policy_row_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    action_type text NOT NULL,
    "row" jsonb NOT NULL,
    version integer NOT NULL,
    set_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    approval_id text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.approval_policy_rows (
    action_type text NOT NULL,
    "row" jsonb NOT NULL,
    version integer NOT NULL,
    set_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    approval_id text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT approval_policy_rows_version_ck CHECK ((version >= 1))
);

CREATE TABLE identity.auth_attempts (
    user_id uuid NOT NULL,
    kind text NOT NULL,
    failures integer DEFAULT 0 NOT NULL,
    consecutive_failures integer DEFAULT 0 NOT NULL,
    window_started_at timestamp with time zone DEFAULT now() NOT NULL,
    locked_until timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT auth_attempts_consecutive_failures_check CHECK ((consecutive_failures >= 0)),
    CONSTRAINT auth_attempts_failures_check CHECK ((failures >= 0)),
    CONSTRAINT auth_attempts_kind_check CHECK ((kind = ANY (ARRAY['password'::text, 'mfa'::text])))
);

CREATE TABLE identity.auth_flows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    subject_hash text NOT NULL,
    user_id uuid,
    code_hash text,
    status text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT auth_flows_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT auth_flows_code_hash_check CHECK (((code_hash IS NULL) OR (code_hash ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT auth_flows_kind_check CHECK ((kind = ANY (ARRAY['password_reset'::text, 'handle_recovery'::text, 'signup'::text, 'login_code'::text, 'new_device'::text, 'wallet_link'::text, 'wallet_signin'::text, 'phone_link'::text]))),
    CONSTRAINT auth_flows_status_check CHECK ((status = ANY (ARRAY['code_sent'::text, 'suppressed'::text, 'locked'::text, 'consumed'::text]))),
    CONSTRAINT auth_flows_subject_hash_check CHECK ((subject_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.auth_signing_keys (
    key_id text NOT NULL,
    state text NOT NULL,
    activated_at timestamp with time zone DEFAULT now() NOT NULL,
    retired_at timestamp with time zone,
    actor_id uuid NOT NULL,
    approval_id text NOT NULL,
    CONSTRAINT auth_signing_keys_key_id_check CHECK ((key_id ~ '^[a-z0-9][a-z0-9._-]{0,31}$'::text)),
    CONSTRAINT auth_signing_keys_state_check CHECK ((state = ANY (ARRAY['active'::text, 'verify_only'::text, 'removed'::text])))
);

CREATE TABLE identity.birth_dates (
    user_id uuid NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    key_id text DEFAULT 'v1'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.blueprint_lifecycle (
    user_id uuid NOT NULL,
    blueprint_id uuid NOT NULL,
    created_at timestamp with time zone,
    deleted_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.compromise_case_notes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    case_id uuid NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    body text NOT NULL,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT compromise_case_notes_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 4000))),
    CONSTRAINT compromise_case_notes_client_request_id_check CHECK (((char_length(client_request_id) >= 8) AND (char_length(client_request_id) <= 100))),
    CONSTRAINT compromise_case_notes_kind_check CHECK ((kind = 'stolen_funds'::text))
);

CREATE TABLE identity.compromise_case_reviews (
    case_id uuid NOT NULL,
    item text NOT NULL,
    reviewed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT compromise_case_reviews_item_check CHECK ((item = ANY (ARRAY['devices'::text, 'addresses'::text])))
);

CREATE TABLE identity.compromise_cases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    state text DEFAULT 'open'::text NOT NULL,
    freeze_id uuid,
    sessions_ended integer NOT NULL,
    keys_ended integer NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT compromise_cases_keys_ended_check CHECK ((keys_ended >= 0)),
    CONSTRAINT compromise_cases_sessions_ended_check CHECK ((sessions_ended >= 0)),
    CONSTRAINT compromise_cases_state_check CHECK ((state = ANY (ARRAY['open'::text, 'closed'::text])))
);

CREATE TABLE identity.contact_change_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    channel text NOT NULL,
    event text NOT NULL,
    old_target text,
    new_target text,
    old_notice text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contact_change_audit_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'phone'::text]))),
    CONSTRAINT contact_change_audit_event_check CHECK ((event = ANY (ARRAY['begin'::text, 'confirm'::text, 'remove'::text]))),
    CONSTRAINT contact_change_audit_old_notice_check CHECK (((old_notice IS NULL) OR (old_notice = ANY (ARRAY['sent'::text, 'failed'::text, 'unsent'::text]))))
);

CREATE TABLE identity.contact_change_proofs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    channel text NOT NULL,
    target text NOT NULL,
    code_hash text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contact_change_proofs_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT contact_change_proofs_channel_check CHECK ((channel = ANY (ARRAY['email'::text, 'phone'::text]))),
    CONSTRAINT contact_change_proofs_code_hash_check CHECK ((code_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.customer_detail_events (
    audit_id uuid NOT NULL,
    request_id uuid NOT NULL,
    actor_id uuid,
    user_id uuid NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    stored boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.customer_detail_reviews (
    review_id uuid NOT NULL,
    user_id uuid NOT NULL,
    status text NOT NULL,
    fields text[] NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    key_id text DEFAULT 'v1'::text NOT NULL,
    document_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    reason text NOT NULL,
    requested_by uuid NOT NULL,
    requested_at timestamp with time zone NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    decision_note text,
    CONSTRAINT customer_detail_reviews_decision_ck CHECK ((((status = 'open'::text) = (decided_by IS NULL)) AND ((decided_by IS NULL) = (decided_at IS NULL)) AND ((decided_by IS NULL) = (decision_note IS NULL)) AND ((decided_by IS NULL) OR (decided_by <> requested_by)))),
    CONSTRAINT customer_detail_reviews_decision_note_check CHECK (((decision_note IS NULL) OR ((char_length(decision_note) >= 12) AND (char_length(decision_note) <= 255)))),
    CONSTRAINT customer_detail_reviews_document_ids_check CHECK ((cardinality(document_ids) <= 5)),
    CONSTRAINT customer_detail_reviews_fields_check CHECK ((((cardinality(fields) >= 1) AND (cardinality(fields) <= 3)) AND (fields <@ ARRAY['legalName'::text, 'dateOfBirth'::text, 'taxNumber'::text]))),
    CONSTRAINT customer_detail_reviews_reason_check CHECK (((char_length(reason) >= 12) AND (char_length(reason) <= 255))),
    CONSTRAINT customer_detail_reviews_status_check CHECK ((status = ANY (ARRAY['open'::text, 'passed'::text, 'rejected'::text])))
);

CREATE TABLE identity.customer_details (
    user_id uuid NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    key_id text DEFAULT 'v1'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by uuid NOT NULL,
    CONSTRAINT customer_details_version_check CHECK ((version >= 0))
);

CREATE TABLE identity.customer_step_ups (
    challenge_id uuid NOT NULL,
    user_id uuid NOT NULL,
    session_id text NOT NULL,
    scope text NOT NULL,
    purpose text NOT NULL,
    amount text,
    target text,
    payload_hash text NOT NULL,
    webauthn_challenge text,
    status text NOT NULL,
    approval_id text,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    minted_at timestamp with time zone,
    device_key_id uuid,
    device_signature_alg text,
    device_signature jsonb,
    CONSTRAINT customer_step_ups_hash_ck CHECK ((payload_hash ~ '^sha256:[0-9a-f]{64}$'::text)),
    CONSTRAINT customer_step_ups_mint_ck CHECK ((((status = 'pending'::text) AND (approval_id IS NULL) AND (minted_at IS NULL)) OR ((status = 'minted'::text) AND (approval_id IS NOT NULL) AND (minted_at IS NOT NULL)) OR ((status = 'expired'::text) AND (approval_id IS NULL)))),
    CONSTRAINT customer_step_ups_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'minted'::text, 'expired'::text])))
);

CREATE TABLE identity.death_notices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subject_user_id uuid NOT NULL,
    case_ref text NOT NULL,
    status text DEFAULT 'received'::text NOT NULL,
    reporter_kind text NOT NULL,
    evidence_document_ids uuid[] DEFAULT '{}'::uuid[] NOT NULL,
    recorded_by uuid NOT NULL,
    received_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    decided_by uuid,
    approval_id text,
    approved_by uuid,
    frozen_control_version bigint,
    created_published_at timestamp with time zone,
    confirmed_published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT death_notices_case_ref_check CHECK (((char_length(case_ref) >= 1) AND (char_length(case_ref) <= 64))),
    CONSTRAINT death_notices_four_eyes CHECK (((status <> 'confirmed'::text) OR ((approved_by IS NOT NULL) AND (approved_by <> decided_by) AND (frozen_control_version IS NOT NULL)))),
    CONSTRAINT death_notices_recorder_not_subject CHECK ((recorded_by <> subject_user_id)),
    CONSTRAINT death_notices_reporter_kind_check CHECK ((reporter_kind = ANY (ARRAY['executor'::text, 'administrator'::text, 'family'::text, 'other'::text]))),
    CONSTRAINT death_notices_status_check CHECK ((status = ANY (ARRAY['received'::text, 'confirmed'::text, 'rejected'::text])))
);

CREATE TABLE identity.developer_sandbox_keys (
    api_key_id uuid NOT NULL,
    sandbox_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.developer_sandboxes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT developer_sandboxes_name_check CHECK (((length(name) >= 1) AND (length(name) <= 40))),
    CONSTRAINT developer_sandboxes_request_id_check CHECK (((length(request_id) >= 8) AND (length(request_id) <= 200)))
);

CREATE TABLE identity.device_authorisations (
    flow_id uuid NOT NULL,
    user_id uuid NOT NULL,
    secret_hash text NOT NULL,
    mfa boolean NOT NULL,
    label text NOT NULL,
    approved_at timestamp with time zone,
    approved_by_session uuid,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    recovery_code boolean DEFAULT false NOT NULL,
    CONSTRAINT device_authorisations_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 120))),
    CONSTRAINT device_authorisations_secret_hash_check CHECK ((secret_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.device_signing_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    trusted_device_id uuid NOT NULL,
    alg text NOT NULL,
    public_key jsonb NOT NULL,
    fingerprint text NOT NULL,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT device_signing_keys_alg_check CHECK ((alg = 'mldsa65+p256.v1'::text)),
    CONSTRAINT device_signing_keys_fingerprint_check CHECK ((fingerprint ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.email_confirmation_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.email_confirmation_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    event text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_confirmation_audit_event_ck CHECK ((event = ANY (ARRAY['requested'::text, 'confirmed'::text, 'refused'::text]))),
    CONSTRAINT email_confirmation_audit_reason_ck CHECK ((reason = ANY (ARRAY['issued'::text, 'confirmed'::text, 'expired'::text, 'reused'::text, 'mismatch'::text, 'confirmed_code'::text, 'wrong_code'::text, 'code_locked'::text])))
);

CREATE TABLE identity.email_confirmation_proofs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    code_hash text NOT NULL,
    email_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    pin_hash text,
    pin_attempts integer DEFAULT 0 NOT NULL,
    CONSTRAINT email_confirmation_proofs_code_hash_check CHECK ((code_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT email_confirmation_proofs_email_hash_check CHECK ((email_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.extra_controls (
    user_id uuid NOT NULL,
    controls text[] NOT NULL,
    allowance_amount numeric(36,8) NOT NULL,
    allowance_asset text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT extra_controls_allowance_amount_check CHECK ((allowance_amount > (0)::numeric)),
    CONSTRAINT extra_controls_allowance_asset_check CHECK ((allowance_asset = ANY (ARRAY['USDT'::text, 'USDC'::text]))),
    CONSTRAINT extra_controls_controls_check CHECK (((cardinality(controls) >= 1) AND (controls <@ ARRAY['known_locations'::text, 'trusted_contacts'::text, 'secret_qr'::text, 'video_fallback'::text])))
);

CREATE TABLE identity.founder_control_audit (
    audit_id uuid NOT NULL,
    request_id uuid NOT NULL,
    actor_id uuid,
    kind text NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT founder_control_audit_kind_check CHECK ((kind = ANY (ARRAY['identity'::text, 'entitlement'::text, 'bootstrap'::text, 'closure'::text, 'tier'::text, 'archive'::text])))
);

CREATE TABLE identity.founder_control_configuration (
    singleton boolean DEFAULT true NOT NULL,
    founder_ids uuid[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT founder_control_configuration_founder_ids_check CHECK (((cardinality(founder_ids) = 2) AND (founder_ids[1] <> founder_ids[2]))),
    CONSTRAINT founder_control_configuration_singleton_check CHECK (singleton)
);

CREATE TABLE identity.founder_control_requests (
    request_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    fingerprint text NOT NULL,
    audit_id uuid NOT NULL
);

CREATE TABLE identity.founder_invites_used (
    hash text NOT NULL,
    user_id uuid NOT NULL,
    used_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT founder_invites_used_hash_check CHECK ((hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.founder_operator_entitlements (
    user_id uuid NOT NULL,
    enabled boolean NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT founder_operator_entitlements_version_check CHECK ((version > 0))
);

CREATE TABLE identity.founder_session_scope_audit (
    audit_id uuid NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    scopes text[] NOT NULL,
    config_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT founder_session_scope_audit_config_hash_check CHECK ((char_length(config_hash) = 64))
);

CREATE TABLE identity.handle_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    session_id text NOT NULL,
    event text NOT NULL,
    old_handle public.citext,
    new_handle public.citext,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT handle_audit_changed_ck CHECK (((event = 'changed'::text) = ((old_handle IS NOT NULL) AND (new_handle IS NOT NULL)))),
    CONSTRAINT handle_audit_event_ck CHECK ((event = ANY (ARRAY['changed'::text, 'discoverable_on'::text, 'discoverable_off'::text])))
);

CREATE TABLE identity.handle_lookup_budget (
    user_id uuid NOT NULL,
    window_started_at timestamp with time zone NOT NULL,
    hits integer NOT NULL,
    CONSTRAINT handle_lookup_budget_hits_check CHECK ((hits >= 1))
);

CREATE TABLE identity.kyc_capabilities (
    user_id uuid NOT NULL,
    capability text NOT NULL,
    state text NOT NULL,
    case_id uuid,
    decided_by text,
    reason_code text,
    version integer DEFAULT 1 NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyc_capabilities_capability_check CHECK ((capability = ANY (ARRAY['custody_crypto'::text, 'custody_fiat'::text, 'transfer_crypto'::text, 'transfer_fiat'::text, 'trade_crypto'::text]))),
    CONSTRAINT kyc_capabilities_inactive_has_reason CHECK (((state <> 'inactive'::text) OR ((reason_code IS NOT NULL) AND (decided_by IS NOT NULL)))),
    CONSTRAINT kyc_capabilities_reason_code_check CHECK (((reason_code IS NULL) OR (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'::text))),
    CONSTRAINT kyc_capabilities_state_check CHECK ((state = ANY (ARRAY['unrequested'::text, 'pending'::text, 'active'::text, 'inactive'::text]))),
    CONSTRAINT kyc_capabilities_version_check CHECK ((version >= 1))
);

CREATE TABLE identity.kyc_capability_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    capability text NOT NULL,
    version integer NOT NULL,
    state text NOT NULL,
    case_id uuid,
    decided_by text,
    reason_code text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyc_capability_events_state_check CHECK ((state = ANY (ARRAY['unrequested'::text, 'pending'::text, 'active'::text, 'inactive'::text]))),
    CONSTRAINT kyc_capability_events_version_check CHECK ((version >= 1))
);

CREATE TABLE identity.kyc_case_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    case_id uuid NOT NULL,
    version integer NOT NULL,
    state text NOT NULL,
    reason_code text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT kyc_case_events_state_check CHECK ((state = ANY (ARRAY['submitted'::text, 'approved'::text, 'rejected'::text, 'expired'::text]))),
    CONSTRAINT kyc_case_events_version_check CHECK ((version >= 1))
);

CREATE TABLE identity.kyc_cases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    record_id uuid NOT NULL,
    previous_case_id uuid,
    state text DEFAULT 'submitted'::text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    reason_code text,
    customer_note text,
    note_visible boolean DEFAULT false NOT NULL,
    decided_by text,
    decided_at timestamp with time zone,
    backfilled boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyc_cases_customer_note_check CHECK (((customer_note IS NULL) OR ((char_length(customer_note) >= 1) AND (char_length(customer_note) <= 500)))),
    CONSTRAINT kyc_cases_reason_code_check CHECK (((reason_code IS NULL) OR (reason_code ~ '^[a-z][a-z0-9_]{1,63}$'::text))),
    CONSTRAINT kyc_cases_reject_has_reason CHECK (((state <> 'rejected'::text) OR (reason_code IS NOT NULL) OR backfilled)),
    CONSTRAINT kyc_cases_state_check CHECK ((state = ANY (ARRAY['submitted'::text, 'approved'::text, 'rejected'::text, 'expired'::text]))),
    CONSTRAINT kyc_cases_version_check CHECK ((version >= 1))
);

CREATE TABLE identity.kyc_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    content_type text NOT NULL,
    byte_length integer NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    key_id text DEFAULT 'v1'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    stored_by text,
    CONSTRAINT kyc_documents_byte_length_ck CHECK (((byte_length > 0) AND (byte_length <= 10485760)))
);

CREATE TABLE identity.kyc_poa_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    type text NOT NULL,
    country text NOT NULL,
    issued_on date NOT NULL,
    country_mismatch boolean NOT NULL,
    file_sha256 text NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyc_poa_submissions_country_check CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT kyc_poa_submissions_file_sha256_check CHECK ((file_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT kyc_poa_submissions_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'accepted'::text, 'rejected'::text]))),
    CONSTRAINT kyc_poa_submissions_type_check CHECK ((type ~ '^[a-z][a-z0-9_]{1,63}$'::text))
);

CREATE TABLE identity.kyc_profile_drafts (
    user_id uuid NOT NULL,
    tier text NOT NULL,
    step smallint NOT NULL,
    version integer NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    key_id text DEFAULT 'v1'::text NOT NULL,
    last_save text,
    record_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyc_profile_drafts_step_check CHECK (((step >= 1) AND (step <= 6))),
    CONSTRAINT kyc_profile_drafts_tier_check CHECK ((tier = ANY (ARRAY['basic'::text, 'full'::text, 'institutional'::text]))),
    CONSTRAINT kyc_profile_drafts_version_check CHECK ((version >= 1))
);

CREATE TABLE identity.kyc_profile_submissions (
    record_id uuid NOT NULL,
    user_id uuid NOT NULL,
    tier text NOT NULL,
    ciphertext bytea NOT NULL,
    nonce bytea NOT NULL,
    key_id text DEFAULT 'v1'::text NOT NULL,
    submitted_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyc_profile_submissions_tier_check CHECK ((tier = ANY (ARRAY['basic'::text, 'full'::text, 'institutional'::text])))
);

CREATE TABLE identity.kyc_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    tier identity.kyc_tier NOT NULL,
    provider_ref text,
    jurisdiction text NOT NULL,
    status identity.kyc_status DEFAULT 'pending'::identity.kyc_status NOT NULL,
    reviewed_at timestamp with time zone,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reviewed_by text
);

CREATE TABLE identity.kyc_selfie_handoffs (
    token_sha256 text NOT NULL,
    user_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    selfie_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyc_selfie_handoffs_token_sha256_check CHECK ((token_sha256 ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.kyc_selfies (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    document_id uuid NOT NULL,
    via text NOT NULL,
    status text DEFAULT 'provided'::text NOT NULL,
    decided_by uuid,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT kyc_selfies_check CHECK (((status = 'provided'::text) = (decided_at IS NULL))),
    CONSTRAINT kyc_selfies_status_check CHECK ((status = ANY (ARRAY['provided'::text, 'accepted'::text, 'rejected'::text]))),
    CONSTRAINT kyc_selfies_via_check CHECK ((via = ANY (ARRAY['this_device'::text, 'handoff'::text])))
);

CREATE TABLE identity.location_consent_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    consent boolean NOT NULL,
    changed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE identity.mail_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    flow_id uuid,
    purpose text NOT NULL,
    recipient text NOT NULL,
    code text,
    handle text,
    expires_at timestamp with time zone NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    user_id uuid,
    dedupe_key text,
    body_hash text,
    detail text,
    failed_sends integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone,
    CONSTRAINT mail_outbox_owner_check CHECK (((flow_id IS NOT NULL) OR ((dedupe_key IS NOT NULL) AND (user_id IS NOT NULL) AND (body_hash IS NOT NULL)))),
    CONSTRAINT mail_outbox_purpose_check CHECK ((purpose = ANY (ARRAY['password-reset'::text, 'reset-no-account'::text, 'handle-recovery'::text, 'handle-recovery-no-account'::text, 'signup-code'::text, 'signup-existing'::text, 'login-code'::text, 'login-no-account'::text, 'new-device-code'::text, 'withdraw-address-approval'::text, 'password-changed'::text, 'mfa-reset-code'::text, 'mfa-reset-started'::text, 'mfa-reset-cancelled'::text, 'mfa-reset-completed'::text, 'factor-changed'::text, 'support-recovery'::text, 'support-recovery-used'::text, 'appeal-decided'::text, 'support-chat-email'::text, 'self-freeze-lift-asked'::text]))),
    CONSTRAINT mail_outbox_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sent'::text, 'suppressed'::text, 'undeliverable'::text, 'unknown'::text])))
);

CREATE TABLE identity.mail_source_attempts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    door text NOT NULL,
    source_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mail_source_attempts_door_check CHECK ((door = ANY (ARRAY['signup'::text, 'email_confirm'::text, 'login_code'::text, 'password_reset'::text])))
);

CREATE TABLE identity.mfa_resets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    state text NOT NULL,
    factor_enrolled_at timestamp with time zone,
    code_hash text,
    code_expires_at timestamp with time zone NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    wait_seconds integer,
    waiting_since timestamp with time zone,
    completes_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    cancelled_by_session uuid,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT mfa_resets_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT mfa_resets_check CHECK (((state = 'waiting'::text) <= ((completes_at IS NOT NULL) AND (waiting_since IS NOT NULL)))),
    CONSTRAINT mfa_resets_check1 CHECK (((completes_at IS NULL) OR (completes_at >= waiting_since))),
    CONSTRAINT mfa_resets_code_hash_check CHECK (((code_hash IS NULL) OR (code_hash ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT mfa_resets_state_check CHECK ((state = ANY (ARRAY['code_sent'::text, 'locked'::text, 'waiting'::text, 'cancelled'::text, 'completed'::text, 'expired'::text]))),
    CONSTRAINT mfa_resets_wait_seconds_check CHECK (((wait_seconds IS NULL) OR (wait_seconds >= 0)))
);

CREATE TABLE identity.navigator_session_projections (
    session_id text NOT NULL,
    user_id text NOT NULL,
    status text NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT navigator_session_projections_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);

CREATE TABLE identity.oauth_apps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    client_id text NOT NULL,
    developer_user_id uuid NOT NULL,
    name text NOT NULL,
    name_key text NOT NULL,
    description text,
    logo_url text,
    redirect_urls text[] NOT NULL,
    scopes text[] NOT NULL,
    confidential boolean NOT NULL,
    secret_hash text,
    secret_rolled_at timestamp with time zone,
    last_roll_request_id text,
    status text DEFAULT 'pending'::text NOT NULL,
    request_id text NOT NULL,
    fingerprint text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_reason text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT oauth_apps_check CHECK ((confidential = (secret_hash IS NOT NULL))),
    CONSTRAINT oauth_apps_client_id_check CHECK (((char_length(client_id) >= 8) AND (char_length(client_id) <= 100))),
    CONSTRAINT oauth_apps_description_check CHECK (((description IS NULL) OR (char_length(description) <= 500))),
    CONSTRAINT oauth_apps_fingerprint_check CHECK ((char_length(fingerprint) = 64)),
    CONSTRAINT oauth_apps_name_check CHECK (((char_length(name) >= 2) AND (char_length(name) <= 80))),
    CONSTRAINT oauth_apps_redirect_urls_check CHECK (((cardinality(redirect_urls) >= 1) AND (cardinality(redirect_urls) <= 10))),
    CONSTRAINT oauth_apps_request_id_check CHECK (((char_length(request_id) >= 1) AND (char_length(request_id) <= 200))),
    CONSTRAINT oauth_apps_review_reason_check CHECK (((review_reason IS NULL) OR (char_length(review_reason) <= 500))),
    CONSTRAINT oauth_apps_scopes_check CHECK ((cardinality(scopes) >= 1)),
    CONSTRAINT oauth_apps_secret_hash_check CHECK (((secret_hash IS NULL) OR (char_length(secret_hash) = 64))),
    CONSTRAINT oauth_apps_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'suspended'::text])))
);

CREATE TABLE identity.oauth_codes (
    code_hash text NOT NULL,
    app_id uuid NOT NULL,
    user_id uuid NOT NULL,
    redirect_url text NOT NULL,
    scopes text[] NOT NULL,
    code_challenge text,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT oauth_codes_check CHECK (((used_at IS NULL) = (code_challenge IS NOT NULL))),
    CONSTRAINT oauth_codes_code_hash_check CHECK ((char_length(code_hash) = 64)),
    CONSTRAINT oauth_codes_scopes_check CHECK ((cardinality(scopes) >= 1))
);

CREATE TABLE identity.oauth_tokens (
    token_hash text NOT NULL,
    app_id uuid NOT NULL,
    user_id uuid NOT NULL,
    code_hash text NOT NULL,
    scopes text[] NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT oauth_tokens_scopes_check CHECK ((cardinality(scopes) >= 1)),
    CONSTRAINT oauth_tokens_token_hash_check CHECK ((char_length(token_hash) = 64))
);

CREATE TABLE identity.operation_identity_decisions (
    service text NOT NULL,
    kind text NOT NULL,
    business_id text NOT NULL,
    fingerprint text NOT NULL,
    grant_id uuid,
    decision jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT operation_identity_decisions_fingerprint_check CHECK ((fingerprint ~ '^[a-f0-9]{64}$'::text)),
    CONSTRAINT operation_identity_decisions_service_check CHECK ((service = ANY (ARRAY['svc-trade'::text, 'svc-pay'::text])))
);

CREATE TABLE identity.operator_read_audit (
    audit_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    kind text NOT NULL,
    query_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT operator_read_audit_kind_check CHECK ((kind = ANY (ARRAY['account_search'::text, 'session_list'::text, 'learner_card'::text, 'developer_keys'::text, 'developer_calls'::text]))),
    CONSTRAINT operator_read_audit_query_hash_check CHECK ((char_length(query_hash) = 64))
);

CREATE TABLE identity.org_developer_role_changes (
    org_id uuid NOT NULL,
    request_id text NOT NULL,
    user_id uuid NOT NULL,
    role text,
    actor_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT org_developer_role_changes_role_check CHECK ((role = ANY (ARRAY['keys_admin'::text, 'keys_read'::text])))
);

CREATE TABLE identity.org_developer_roles (
    org_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    updated_by uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT org_developer_roles_role_check CHECK ((role = ANY (ARRAY['keys_admin'::text, 'keys_read'::text])))
);

CREATE TABLE identity.organization_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    org_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    kind text NOT NULL,
    subject_id uuid,
    before text,
    after text,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT organization_history_kind_check CHECK ((kind = ANY (ARRAY['member_removed'::text, 'renamed'::text])))
);

CREATE TABLE identity.organization_member_invites (
    org_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    invited_by uuid NOT NULL,
    second_approver_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT organization_member_invites_admin_approver_ck CHECK (((role <> 'admin'::text) OR ((second_approver_id IS NOT NULL) AND (second_approver_id <> invited_by)))),
    CONSTRAINT organization_member_invites_role_ck CHECK ((role = ANY (ARRAY['admin'::text, 'trader'::text, 'auditor'::text, 'risk-manager'::text])))
);

CREATE TABLE identity.organization_members (
    org_id uuid NOT NULL,
    user_id uuid NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT organization_members_role_ck CHECK ((role = ANY (ARRAY['admin'::text, 'trader'::text, 'auditor'::text, 'risk-manager'::text])))
);

CREATE TABLE identity.organizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT organizations_name_shape_ck CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 128)))
);

CREATE TABLE identity.partner_applications (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    state text NOT NULL,
    qualified_count integer NOT NULL,
    required_count integer NOT NULL,
    decided_by uuid,
    decision_reason text,
    reject_category text,
    reapply_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT partner_applications_approval_ck CHECK (((state <> 'approved'::text) OR (decision_reason IS NOT NULL))),
    CONSTRAINT partner_applications_decision_reason_check CHECK (((decision_reason IS NULL) OR ((char_length(decision_reason) >= 3) AND (char_length(decision_reason) <= 500)))),
    CONSTRAINT partner_applications_not_self_decided_ck CHECK (((decided_by IS NULL) OR (decided_by <> user_id))),
    CONSTRAINT partner_applications_qualified_count_check CHECK ((qualified_count >= 0)),
    CONSTRAINT partner_applications_reject_category_check CHECK (((reject_category IS NULL) OR (reject_category = ANY (ARRAY['not_enough_activity'::text, 'incomplete_application'::text, 'compliance'::text, 'other'::text])))),
    CONSTRAINT partner_applications_rejection_ck CHECK (((state <> 'rejected'::text) OR ((reject_category IS NOT NULL) AND (reapply_at IS NOT NULL) AND (decision_reason IS NOT NULL)))),
    CONSTRAINT partner_applications_required_count_check CHECK ((required_count >= 1)),
    CONSTRAINT partner_applications_state_check CHECK ((state = ANY (ARRAY['submitted'::text, 'approved'::text, 'rejected'::text])))
);

CREATE TABLE identity.password_reset_proofs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    code_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT password_reset_proofs_code_hash_check CHECK ((code_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.pay_step_up_mints (
    audit_id uuid NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    merchant_id uuid NOT NULL,
    scopes text[] NOT NULL,
    factor text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT pay_step_up_mints_factor_check CHECK ((factor = ANY (ARRAY['totp'::text, 'passkey'::text, 'proof'::text])))
);

CREATE TABLE identity.pay_step_up_proofs (
    proof_id uuid NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    method text NOT NULL,
    verified_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    bound_action text,
    bound_key_id uuid,
    consumed_at timestamp with time zone,
    CONSTRAINT pay_step_up_proofs_method_check CHECK ((method = ANY (ARRAY['totp'::text, 'passkey'::text])))
);

CREATE TABLE identity.payee_search_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    event text NOT NULL,
    email_consent boolean,
    phone_consent boolean,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payee_search_audit_event_ck CHECK ((event = ANY (ARRAY['consent'::text, 'phone_set'::text, 'phone_cleared'::text])))
);

CREATE TABLE identity.profile_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    fields text[] NOT NULL,
    old_display_name text,
    new_display_name text,
    old_locale text,
    new_locale text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.profiles (
    user_id uuid NOT NULL,
    display_name text,
    avatar_url text,
    modes text[] DEFAULT '{}'::text[] NOT NULL,
    locale text DEFAULT 'en'::text NOT NULL,
    region text,
    blueprint_id uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    version integer DEFAULT 0 NOT NULL,
    account_type text DEFAULT 'individual'::text NOT NULL,
    blueprint_event_at timestamp with time zone,
    CONSTRAINT profiles_account_type_check CHECK ((account_type = ANY (ARRAY['individual'::text, 'business'::text])))
);

CREATE TABLE identity.rank_state (
    user_id uuid NOT NULL,
    rank integer DEFAULT 0 NOT NULL,
    xp bigint DEFAULT 0 NOT NULL,
    season_xp bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rank_state_xp_non_negative_ck CHECK (((xp >= 0) AND (season_xp >= 0)))
);

CREATE TABLE identity.rank_thresholds (
    rank integer NOT NULL,
    xp_required bigint NOT NULL,
    title text NOT NULL,
    perks jsonb NOT NULL
);

CREATE TABLE identity.receive_contact_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    session_id text NOT NULL,
    channel text NOT NULL,
    event text NOT NULL,
    target public.citext NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT receive_contact_audit_event_ck CHECK ((event = ANY (ARRAY['added'::text, 'code_sent'::text, 'verified'::text, 'removed'::text])))
);

CREATE TABLE identity.receive_contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    channel text NOT NULL,
    target public.citext NOT NULL,
    code_hash text,
    code_expires_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT receive_contacts_attempts_ck CHECK ((attempts >= 0)),
    CONSTRAINT receive_contacts_channel_ck CHECK ((channel = ANY (ARRAY['email'::text, 'phone'::text]))),
    CONSTRAINT receive_contacts_code_ck CHECK (((code_hash IS NULL) = (code_expires_at IS NULL)))
);

CREATE TABLE identity.recovery_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    public_material_hash text NOT NULL,
    label text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    alg text DEFAULT 'p256.v1'::text NOT NULL,
    CONSTRAINT recovery_keys_alg_ck CHECK ((alg = ANY (ARRAY['p256.v1'::text, 'mldsa65+p256.v1'::text]))),
    CONSTRAINT recovery_keys_kind_check CHECK ((kind = ANY (ARRAY['passkey'::text, 'key'::text, 'guardian'::text]))),
    CONSTRAINT recovery_keys_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 64))),
    CONSTRAINT recovery_keys_public_material_hash_check CHECK ((public_material_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE identity.recovery_plans (
    user_id uuid NOT NULL,
    heir_user_id uuid,
    threshold integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT recovery_plans_heir_not_self CHECK (((heir_user_id IS NULL) OR (heir_user_id <> user_id))),
    CONSTRAINT recovery_plans_threshold_check CHECK ((threshold >= 1))
);

CREATE TABLE identity.referral_activity (
    user_id uuid NOT NULL,
    last_fee_at timestamp with time zone NOT NULL
);

CREATE TABLE identity.referral_codes (
    user_id uuid NOT NULL,
    code text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referral_codes_code_check CHECK ((code ~ '^[A-HJ-NP-Z2-9]{4,16}$'::text))
);

CREATE TABLE identity.referral_edges (
    user_id uuid NOT NULL,
    referrer_id uuid NOT NULL,
    attributed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referral_edges_no_self_ck CHECK ((user_id <> referrer_id))
);

CREATE TABLE identity.referral_lapses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    referrer_id uuid NOT NULL,
    attributed_at timestamp with time zone NOT NULL,
    last_activity_at timestamp with time zone NOT NULL,
    period_seconds integer NOT NULL,
    lapsed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT referral_lapses_period_seconds_check CHECK ((period_seconds > 0))
);

CREATE TABLE identity.referral_rebind_requests (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    from_referrer_id uuid,
    to_referrer_id uuid NOT NULL,
    reason text NOT NULL,
    state text NOT NULL,
    approval_id text,
    approval_operation_id text,
    approval_expires_at timestamp with time zone,
    decided_by uuid,
    decision_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    applied_at timestamp with time zone,
    CONSTRAINT referral_rebind_not_self_ck CHECK ((user_id <> to_referrer_id)),
    CONSTRAINT referral_rebind_requests_decision_reason_check CHECK (((decision_reason IS NULL) OR ((char_length(decision_reason) >= 3) AND (char_length(decision_reason) <= 500)))),
    CONSTRAINT referral_rebind_requests_reason_check CHECK (((char_length(reason) >= 3) AND (char_length(reason) <= 500))),
    CONSTRAINT referral_rebind_requests_state_check CHECK ((state = ANY (ARRAY['submitted'::text, 'under_review'::text, 'approved'::text, 'rejected'::text, 'withdrawn'::text, 'expired'::text])))
);

CREATE TABLE identity.retired_handles (
    handle public.citext NOT NULL,
    user_id uuid NOT NULL,
    retired_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.saved_recipient_commands (
    owner_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    action text NOT NULL,
    recipient_id uuid NOT NULL,
    label text,
    result text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT saved_recipient_commands_action_ck CHECK ((action = ANY (ARRAY['add'::text, 'remove'::text]))),
    CONSTRAINT saved_recipient_commands_key_ck CHECK (((length(btrim(idempotency_key)) >= 8) AND (length(btrim(idempotency_key)) <= 64))),
    CONSTRAINT saved_recipient_commands_label_ck CHECK ((((action = 'add'::text) AND (label IS NOT NULL)) OR ((action = 'remove'::text) AND (label IS NULL)))),
    CONSTRAINT saved_recipient_commands_result_ck CHECK ((result = ANY (ARRAY['saved'::text, 'removed'::text, 'absent'::text])))
);

CREATE TABLE identity.saved_recipients (
    owner_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    label text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT saved_recipients_label_ck CHECK ((((char_length(label) >= 1) AND (char_length(label) <= 40)) AND (label !~ '[[:cntrl:]]'::text))),
    CONSTRAINT saved_recipients_not_self_ck CHECK ((owner_id <> recipient_id))
);

CREATE TABLE identity.security_factor_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    notice_key text NOT NULL,
    change text NOT NULL,
    changed_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    trusted_device_id uuid,
    reviewed_at timestamp with time zone,
    CONSTRAINT security_factor_events_change_check CHECK ((change = ANY (ARRAY['totp_added'::text, 'totp_removed'::text, 'totp_replaced'::text, 'passkey_added'::text, 'passkey_removed'::text, 'password_changed'::text, 'new_device'::text, 'api_key_revoked'::text])))
);

CREATE TABLE identity.self_freeze_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token_hash text NOT NULL,
    email_hash text NOT NULL,
    purpose text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    used_at timestamp with time zone,
    freeze_id uuid,
    frozen_since timestamp with time zone,
    CONSTRAINT self_freeze_links_used_ck CHECK (((used_at IS NULL) = (frozen_since IS NULL)))
);

CREATE TABLE identity.session_revoke_receipts (
    actor_id uuid NOT NULL,
    client_request_id text NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT session_revoke_receipts_client_request_id_check CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 200))),
    CONSTRAINT session_revoke_receipts_fingerprint_check CHECK ((char_length(fingerprint) = 64))
);

CREATE TABLE identity.sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    refresh_hash text NOT NULL,
    device text,
    ip text,
    mfa boolean DEFAULT false NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked boolean DEFAULT false NOT NULL,
    reuse_detected_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_used_at timestamp with time zone DEFAULT now() NOT NULL,
    rotated_at timestamp with time zone,
    successor_id uuid,
    successor_refresh text,
    family_id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_agent text,
    country text,
    trusted_device_id uuid,
    active_at timestamp with time zone,
    signed_in_with text,
    CONSTRAINT sessions_signed_in_with_check CHECK ((signed_in_with = ANY (ARRAY['sign_up'::text, 'password'::text, 'passkey'::text, 'email_code'::text, 'device'::text, 'wallet'::text, 'social'::text])))
);

CREATE TABLE identity.sign_in_location_signals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    session_id uuid NOT NULL,
    region text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sign_in_location_signals_region_check CHECK ((region ~ '^[A-Z]{2}$'::text))
);

CREATE TABLE identity.signin_address_failures (
    address_hash text NOT NULL,
    window_started_at timestamp with time zone NOT NULL,
    failures integer NOT NULL,
    CONSTRAINT signin_address_failures_failures_check CHECK ((failures > 0))
);

CREATE TABLE identity.signin_challenges_used (
    token_hash text NOT NULL,
    used_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL
);

CREATE TABLE identity.signin_phones (
    user_id uuid NOT NULL,
    phone text NOT NULL,
    linked_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT signin_phones_phone_check CHECK ((phone ~ '^\+[1-9][0-9]{6,14}$'::text))
);

CREATE TABLE identity.signup_drafts (
    flow_id uuid NOT NULL,
    handle text NOT NULL,
    email text NOT NULL,
    password_hash text NOT NULL,
    country text NOT NULL,
    account_type text NOT NULL,
    referrer_id uuid,
    last_sent_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    birth_ciphertext bytea,
    birth_nonce bytea,
    CONSTRAINT signup_drafts_account_type_check CHECK ((account_type = ANY (ARRAY['individual'::text, 'business'::text]))),
    CONSTRAINT signup_drafts_country_check CHECK ((country ~ '^[A-Z]{2}$'::text))
);

CREATE TABLE identity.social_flows (
    state_hash text NOT NULL,
    provider text NOT NULL,
    purpose text NOT NULL,
    user_id uuid,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_flows_check CHECK (((purpose = 'link'::text) = (user_id IS NOT NULL))),
    CONSTRAINT social_flows_purpose_check CHECK ((purpose = ANY (ARRAY['signin'::text, 'link'::text]))),
    CONSTRAINT social_flows_state_hash_check CHECK ((char_length(state_hash) = 64))
);

CREATE TABLE identity.social_identities (
    provider text NOT NULL,
    subject text NOT NULL,
    user_id uuid NOT NULL,
    relay_email text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_identities_provider_check CHECK ((provider ~ '^[a-z0-9-]{1,32}$'::text)),
    CONSTRAINT social_identities_subject_check CHECK (((char_length(subject) >= 1) AND (char_length(subject) <= 255)))
);

CREATE TABLE identity.social_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    author_id uuid NOT NULL,
    body text NOT NULL,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT social_posts_body_check CHECK (((char_length(body) >= 1) AND (char_length(body) <= 500))),
    CONSTRAINT social_posts_client_request_id_check CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 200)))
);

CREATE TABLE identity.staff_account_freezes (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    published_at timestamp with time zone
);

CREATE TABLE identity.staff_change_audit (
    audit_id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id text NOT NULL,
    action text NOT NULL,
    actor_id uuid NOT NULL,
    approver_id uuid,
    approval_id text,
    staff_id uuid,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.staff_invite_tokens (
    token_hash text NOT NULL,
    staff_id uuid NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    used_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.staff_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email public.citext NOT NULL,
    display_name text NOT NULL,
    user_id uuid,
    status text DEFAULT 'invited'::text NOT NULL,
    role_ids text[] DEFAULT '{}'::text[] NOT NULL,
    invited_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    approval_id text NOT NULL,
    request_id text NOT NULL,
    invited_at timestamp with time zone DEFAULT now() NOT NULL,
    activated_at timestamp with time zone,
    disabled_at timestamp with time zone,
    last_sign_in_at timestamp with time zone,
    version integer DEFAULT 1 NOT NULL,
    CONSTRAINT staff_members_active_ck CHECK (((status = 'invited'::text) OR (user_id IS NOT NULL))),
    CONSTRAINT staff_members_status_ck CHECK ((status = ANY (ARRAY['invited'::text, 'active'::text, 'disabled'::text])))
);

CREATE TABLE identity.step_up_audit (
    audit_id uuid NOT NULL,
    event text NOT NULL,
    challenge_id uuid,
    approval_id text,
    user_id uuid NOT NULL,
    session_id text NOT NULL,
    scope text NOT NULL,
    purpose text NOT NULL,
    amount text,
    target text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT step_up_audit_event_ck CHECK ((event = ANY (ARRAY['minted'::text, 'consumed'::text])))
);

CREATE TABLE identity.sub_account_features (
    sub_account_id uuid NOT NULL,
    feature text NOT NULL,
    enabled_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sub_account_features_feature_check CHECK ((feature = ANY (ARRAY['spot'::text, 'convert'::text, 'futures'::text, 'algo'::text, 'copy'::text])))
);

CREATE TABLE identity.sub_account_label_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sub_account_id uuid NOT NULL,
    user_id uuid NOT NULL,
    session_id text NOT NULL,
    old_label text NOT NULL,
    new_label text NOT NULL,
    old_purpose text,
    new_purpose text,
    at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE identity.sub_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    parent_user_id uuid NOT NULL,
    label text NOT NULL,
    purpose text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked boolean DEFAULT false NOT NULL,
    frozen integer DEFAULT 0 NOT NULL,
    kind text DEFAULT 'standard'::text NOT NULL,
    nickname text,
    CONSTRAINT sub_accounts_frozen_ck CHECK ((frozen = ANY (ARRAY[0, 1]))),
    CONSTRAINT sub_accounts_kind_check CHECK ((kind = ANY (ARRAY['standard'::text, 'managed'::text, 'derivatives'::text, 'spot'::text]))),
    CONSTRAINT sub_accounts_nickname_check CHECK (((nickname IS NULL) OR (nickname ~ '^[A-Za-z0-9]{5,20}$'::text)))
);

CREATE TABLE identity.support_account_freezes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    ticket_id uuid NOT NULL,
    operator_id uuid NOT NULL,
    reason text NOT NULL,
    restriction_version bigint NOT NULL,
    restriction_set boolean NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT support_account_freezes_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500)))
);

CREATE TABLE identity.support_recovery_cases (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    state text NOT NULL,
    reason text NOT NULL,
    opened_by uuid NOT NULL,
    open_request_id text NOT NULL,
    approval_id text,
    approved_by uuid,
    token_hash text,
    link_sent_at timestamp with time zone,
    link_expires_at timestamp with time zone,
    used_at timestamp with time zone,
    closed_by uuid,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_recovery_cases_check CHECK (((state = 'open'::text) <= (token_hash IS NULL))),
    CONSTRAINT support_recovery_cases_check1 CHECK (((state = ANY (ARRAY['link_sent'::text, 'used'::text])) <= ((token_hash IS NOT NULL) AND (link_expires_at IS NOT NULL) AND (approved_by IS NOT NULL)))),
    CONSTRAINT support_recovery_cases_check2 CHECK (((state = 'used'::text) <= (used_at IS NOT NULL))),
    CONSTRAINT support_recovery_cases_check3 CHECK (((approved_by IS NULL) OR (approved_by <> opened_by))),
    CONSTRAINT support_recovery_cases_open_request_id_check CHECK (((char_length(open_request_id) >= 1) AND (char_length(open_request_id) <= 128))),
    CONSTRAINT support_recovery_cases_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT support_recovery_cases_state_check CHECK ((state = ANY (ARRAY['open'::text, 'link_sent'::text, 'used'::text, 'cancelled'::text, 'expired'::text]))),
    CONSTRAINT support_recovery_cases_token_hash_check CHECK (((token_hash IS NULL) OR (token_hash ~ '^[0-9a-f]{64}$'::text)))
);

CREATE TABLE identity.support_withdrawal_freezes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    lock_id uuid NOT NULL,
    ticket_id uuid NOT NULL,
    operator_id uuid NOT NULL,
    reason text NOT NULL,
    lock_set boolean NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT support_withdrawal_freezes_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500)))
);

CREATE TABLE identity.totp_pending_enrolments (
    user_id uuid NOT NULL,
    secret_hash text NOT NULL,
    recovery_code_hashes jsonb DEFAULT '[]'::jsonb NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.trading_checks (
    user_id uuid NOT NULL,
    business_key text NOT NULL,
    outcome text NOT NULL,
    country text NOT NULL,
    record_id uuid NOT NULL,
    name_ciphertext bytea NOT NULL,
    name_nonce bytea NOT NULL,
    key_id text DEFAULT 'v1'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT trading_checks_country_check CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT trading_checks_outcome_check CHECK ((outcome = ANY (ARRAY['cleared'::text, 'held'::text])))
);

CREATE TABLE identity.trading_restrictions (
    user_id uuid NOT NULL,
    restricted boolean NOT NULL,
    version bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    reason_code text,
    CONSTRAINT trading_restrictions_version_check CHECK ((version >= 0))
);

CREATE TABLE identity.trusted_devices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    device_key_hash text NOT NULL,
    label text NOT NULL,
    first_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
    trusted_until timestamp with time zone,
    removed_at timestamp with time zone,
    trusted_by text NOT NULL,
    CONSTRAINT trusted_devices_device_key_hash_check CHECK ((device_key_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT trusted_devices_label_check CHECK (((char_length(label) >= 1) AND (char_length(label) <= 120))),
    CONSTRAINT trusted_devices_trusted_by_check CHECK ((trusted_by = ANY (ARRAY['sign-up'::text, 'sign-in'::text, 'approval'::text])))
);

CREATE TABLE identity.user_phones (
    user_id uuid NOT NULL,
    phone text NOT NULL,
    verified_at timestamp with time zone NOT NULL,
    CONSTRAINT user_phones_phone_check CHECK ((phone ~ '^\+[1-9][0-9]{7,14}$'::text))
);

CREATE TABLE identity.user_preference_receipts (
    user_id uuid NOT NULL,
    client_request_id text NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT user_preference_receipts_client_request_id_check CHECK (((char_length(client_request_id) >= 1) AND (char_length(client_request_id) <= 200))),
    CONSTRAINT user_preference_receipts_fingerprint_check CHECK ((char_length(fingerprint) = 64))
);

CREATE TABLE identity.user_preferences (
    user_id uuid NOT NULL,
    namespace text NOT NULL,
    value jsonb NOT NULL,
    version bigint NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_preferences_namespace_check CHECK ((namespace = ANY (ARRAY['trade.views'::text, 'account.display'::text, 'ui.view'::text, 'home.tiles'::text, 'trade.watchlists'::text, 'trade.screens'::text, 'protocol.token-watchlist'::text, 'protocol.address-watches'::text, 'trade.instant'::text, 'trade.desk.layouts'::text, 'charts.templates'::text, 'trade.desk.settings'::text, 'trade.favorites'::text, 'social.settings'::text]))),
    CONSTRAINT user_preferences_version_check CHECK ((version >= 1))
);

CREATE TABLE identity.users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    handle public.citext NOT NULL,
    email public.citext NOT NULL,
    password_hash text NOT NULL,
    totp_secret text,
    totp_enrolled_at timestamp with time zone,
    webauthn_creds jsonb DEFAULT '[]'::jsonb NOT NULL,
    status identity.user_status DEFAULT 'active'::identity.user_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    recovery_code_hashes jsonb DEFAULT '[]'::jsonb NOT NULL,
    totp_last_step bigint,
    identity_control_version bigint DEFAULT 0 NOT NULL,
    email_verified_at timestamp with time zone,
    phone text,
    phone_verified_at timestamp with time zone,
    payee_email_consent boolean DEFAULT false NOT NULL,
    payee_phone_consent boolean DEFAULT false NOT NULL,
    password_set boolean DEFAULT true NOT NULL,
    totp_label text,
    closed_reason text,
    closed_from_frozen boolean DEFAULT false NOT NULL,
    passkey_second_step boolean DEFAULT false NOT NULL,
    email_code_signin boolean DEFAULT true NOT NULL,
    archived_at timestamp with time zone,
    archive_reason text,
    handle_discoverable boolean DEFAULT true NOT NULL,
    handle_changes integer DEFAULT 0 NOT NULL,
    idle_signout_seconds integer,
    close_grace_until timestamp with time zone,
    CONSTRAINT users_archive_ck CHECK ((((archived_at IS NULL) = (archive_reason IS NULL)) AND ((archive_reason IS NULL) OR (archive_reason = ANY (ARRAY['dormant'::text, 'customer_request'::text, 'duplicate'::text, 'other'::text]))) AND ((archived_at IS NULL) OR (status = 'closed'::identity.user_status)))),
    CONSTRAINT users_close_grace_check CHECK (((close_grace_until IS NULL) OR ((status <> 'closed'::identity.user_status) AND (closed_reason IS NOT NULL)))),
    CONSTRAINT users_closed_reason_check CHECK (((closed_reason IS NULL) OR (closed_reason = ANY (ARRAY['fraud'::text, 'negative_balance'::text, 'bank_reason'::text, 'customer_request'::text, 'other'::text])))),
    CONSTRAINT users_handle_changes_ck CHECK ((handle_changes >= 0)),
    CONSTRAINT users_handle_shape_ck CHECK ((handle OPERATOR(public.~) '^[a-zA-Z0-9_]{3,32}$'::public.citext)),
    CONSTRAINT users_identity_control_version_check CHECK ((identity_control_version >= 0)),
    CONSTRAINT users_idle_signout_seconds_check CHECK ((idle_signout_seconds > 0)),
    CONSTRAINT users_phone_e164_ck CHECK (((phone IS NULL) OR (phone ~ '^\+[1-9][0-9]{7,14}$'::text)))
);

CREATE TABLE identity.waitlist_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email public.citext NOT NULL,
    referral_code text NOT NULL,
    referred_by text,
    "position" bigint NOT NULL,
    referred_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT waitlist_entries_code_ck CHECK ((referral_code ~ '^[a-f0-9]{12}$'::text)),
    CONSTRAINT waitlist_entries_no_self_ck CHECK (((referred_by IS NULL) OR (referred_by <> referral_code))),
    CONSTRAINT waitlist_entries_referred_by_ck CHECK (((referred_by IS NULL) OR (referred_by ~ '^[a-f0-9]{12}$'::text))),
    CONSTRAINT waitlist_entries_referred_count_ck CHECK ((referred_count >= 0))
);

CREATE SEQUENCE identity.waitlist_entries_position_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE identity.waitlist_entries_position_seq OWNED BY identity.waitlist_entries."position";

CREATE TABLE identity.waitlist_releases (
    entry_id uuid NOT NULL,
    wave_id uuid NOT NULL,
    release_key text NOT NULL,
    released_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE identity.waitlist_waves (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    wave_number integer NOT NULL,
    size integer NOT NULL,
    released_count integer NOT NULL,
    flag_key text NOT NULL,
    released_by uuid NOT NULL,
    approved_by uuid NOT NULL,
    released_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT waitlist_waves_count_ck CHECK (((released_count > 0) AND (released_count <= size))),
    CONSTRAINT waitlist_waves_number_ck CHECK ((wave_number > 0)),
    CONSTRAINT waitlist_waves_size_ck CHECK ((size > 0))
);

CREATE TABLE identity.wallet_identities (
    address text NOT NULL,
    user_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallet_identities_address_check CHECK ((address ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE identity.webauthn_challenges (
    challenge text NOT NULL,
    kind text NOT NULL,
    user_id uuid,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT webauthn_challenges_kind_ck CHECK ((kind = ANY (ARRAY['registration'::text, 'authentication'::text, 'step-up'::text, 'second-step'::text, 'owner-proof'::text, 'device-approval'::text])))
);

CREATE TABLE identity.xp_events (
    id bigint NOT NULL,
    user_id uuid NOT NULL,
    source_module text NOT NULL,
    action text NOT NULL,
    xp_delta bigint NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    idempotency_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE identity.xp_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE identity.xp_events_id_seq OWNED BY identity.xp_events.id;

ALTER TABLE ONLY identity.account_appeal_events ALTER COLUMN id SET DEFAULT nextval('identity.account_appeal_events_id_seq'::regclass);

ALTER TABLE ONLY identity.waitlist_entries ALTER COLUMN "position" SET DEFAULT nextval('identity.waitlist_entries_position_seq'::regclass);

ALTER TABLE ONLY identity.xp_events ALTER COLUMN id SET DEFAULT nextval('identity.xp_events_id_seq'::regclass);

ALTER TABLE ONLY identity.account_appeal_events
    ADD CONSTRAINT account_appeal_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.account_appeals
    ADD CONSTRAINT account_appeals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.account_closures
    ADD CONSTRAINT account_closures_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.account_limit_events
    ADD CONSTRAINT account_limit_events_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.account_limit_overrides
    ADD CONSTRAINT account_limit_overrides_pkey PRIMARY KEY (user_id, rail, asset_id);

ALTER TABLE ONLY identity.account_security_locks
    ADD CONSTRAINT account_security_locks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.account_self_freezes
    ADD CONSTRAINT account_self_freezes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.account_tier_assignments
    ADD CONSTRAINT account_tier_assignments_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.action_approval_votes
    ADD CONSTRAINT action_approval_votes_pkey PRIMARY KEY (approval_id, approver_id);

ALTER TABLE ONLY identity.action_approvals
    ADD CONSTRAINT action_approvals_pkey PRIMARY KEY (approval_id);

ALTER TABLE ONLY identity.affiliate_commission_accruals
    ADD CONSTRAINT affiliate_commission_accruals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.affiliate_commission_accruals
    ADD CONSTRAINT affiliate_commission_accruals_unique UNIQUE (fee_event_id, beneficiary_id, hop);

ALTER TABLE ONLY identity.affiliate_freezes
    ADD CONSTRAINT affiliate_freezes_pkey PRIMARY KEY (beneficiary_id);

ALTER TABLE ONLY identity.affiliate_share_hits
    ADD CONSTRAINT affiliate_share_hits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.affiliate_share_tokens
    ADD CONSTRAINT affiliate_share_tokens_pkey PRIMARY KEY (token);

ALTER TABLE ONLY identity.agent_key_approvals
    ADD CONSTRAINT agent_key_approvals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.agent_key_approvals
    ADD CONSTRAINT agent_key_approvals_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY identity.anti_phishing_audit
    ADD CONSTRAINT anti_phishing_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.anti_phishing_codes
    ADD CONSTRAINT anti_phishing_codes_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.api_key_action_audit
    ADD CONSTRAINT api_key_action_audit_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.api_key_calls
    ADD CONSTRAINT api_key_calls_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY identity.api_key_create_requests
    ADD CONSTRAINT api_key_create_requests_pkey PRIMARY KEY (user_id, request_id);

ALTER TABLE ONLY identity.api_key_operator_revocations
    ADD CONSTRAINT api_key_operator_revocations_pkey PRIMARY KEY (key_id);

ALTER TABLE ONLY identity.api_key_request_nonces
    ADD CONSTRAINT api_key_request_nonces_pkey PRIMARY KEY (key_id, nonce);

ALTER TABLE ONLY identity.api_key_rotation_requests
    ADD CONSTRAINT api_key_rotation_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.api_keys
    ADD CONSTRAINT api_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.api_limit_audit
    ADD CONSTRAINT api_limit_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.api_limit_audit
    ADD CONSTRAINT api_limit_audit_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY identity.api_limit_requests
    ADD CONSTRAINT api_limit_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.api_version_defaults
    ADD CONSTRAINT api_version_defaults_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.approval_policy_row_changes
    ADD CONSTRAINT approval_policy_row_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.approval_policy_row_changes
    ADD CONSTRAINT approval_policy_row_changes_approval_id_key UNIQUE (approval_id);

ALTER TABLE ONLY identity.approval_policy_rows
    ADD CONSTRAINT approval_policy_rows_pkey PRIMARY KEY (action_type);

ALTER TABLE ONLY identity.auth_attempts
    ADD CONSTRAINT auth_attempts_pkey PRIMARY KEY (user_id, kind);

ALTER TABLE ONLY identity.auth_flows
    ADD CONSTRAINT auth_flows_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.auth_signing_keys
    ADD CONSTRAINT auth_signing_keys_pkey PRIMARY KEY (key_id);

ALTER TABLE ONLY identity.birth_dates
    ADD CONSTRAINT birth_dates_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.blueprint_lifecycle
    ADD CONSTRAINT blueprint_lifecycle_pkey PRIMARY KEY (user_id, blueprint_id);

ALTER TABLE ONLY identity.compromise_case_notes
    ADD CONSTRAINT compromise_case_notes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.compromise_case_notes
    ADD CONSTRAINT compromise_case_notes_case_id_client_request_id_key UNIQUE (case_id, client_request_id);

ALTER TABLE ONLY identity.compromise_case_reviews
    ADD CONSTRAINT compromise_case_reviews_pkey PRIMARY KEY (case_id, item);

ALTER TABLE ONLY identity.compromise_cases
    ADD CONSTRAINT compromise_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.contact_change_audit
    ADD CONSTRAINT contact_change_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.contact_change_proofs
    ADD CONSTRAINT contact_change_proofs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.customer_detail_events
    ADD CONSTRAINT customer_detail_events_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.customer_detail_reviews
    ADD CONSTRAINT customer_detail_reviews_pkey PRIMARY KEY (review_id);

ALTER TABLE ONLY identity.customer_details
    ADD CONSTRAINT customer_details_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.customer_step_ups
    ADD CONSTRAINT customer_step_ups_pkey PRIMARY KEY (challenge_id);

ALTER TABLE ONLY identity.death_notices
    ADD CONSTRAINT death_notices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.death_notices
    ADD CONSTRAINT death_notices_case_key UNIQUE (subject_user_id, case_ref);

ALTER TABLE ONLY identity.developer_sandbox_keys
    ADD CONSTRAINT developer_sandbox_keys_pkey PRIMARY KEY (api_key_id);

ALTER TABLE ONLY identity.developer_sandboxes
    ADD CONSTRAINT developer_sandboxes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.developer_sandboxes
    ADD CONSTRAINT developer_sandboxes_user_id_request_id_key UNIQUE (user_id, request_id);

ALTER TABLE ONLY identity.device_authorisations
    ADD CONSTRAINT device_authorisations_pkey PRIMARY KEY (flow_id);

ALTER TABLE ONLY identity.device_signing_keys
    ADD CONSTRAINT device_signing_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.email_confirmation_attempts
    ADD CONSTRAINT email_confirmation_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.email_confirmation_audit
    ADD CONSTRAINT email_confirmation_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.email_confirmation_proofs
    ADD CONSTRAINT email_confirmation_proofs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.extra_controls
    ADD CONSTRAINT extra_controls_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.founder_control_audit
    ADD CONSTRAINT founder_control_audit_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.founder_control_configuration
    ADD CONSTRAINT founder_control_configuration_pkey PRIMARY KEY (singleton);

ALTER TABLE ONLY identity.founder_control_requests
    ADD CONSTRAINT founder_control_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY identity.founder_invites_used
    ADD CONSTRAINT founder_invites_used_pkey PRIMARY KEY (hash);

ALTER TABLE ONLY identity.founder_operator_entitlements
    ADD CONSTRAINT founder_operator_entitlements_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.founder_session_scope_audit
    ADD CONSTRAINT founder_session_scope_audit_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.handle_audit
    ADD CONSTRAINT handle_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.handle_lookup_budget
    ADD CONSTRAINT handle_lookup_budget_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.kyc_capabilities
    ADD CONSTRAINT kyc_capabilities_pkey PRIMARY KEY (user_id, capability);

ALTER TABLE ONLY identity.kyc_capability_events
    ADD CONSTRAINT kyc_capability_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.kyc_capability_events
    ADD CONSTRAINT kyc_capability_events_version_key UNIQUE (user_id, capability, version);

ALTER TABLE ONLY identity.kyc_case_events
    ADD CONSTRAINT kyc_case_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.kyc_case_events
    ADD CONSTRAINT kyc_case_events_version_key UNIQUE (case_id, version);

ALTER TABLE ONLY identity.kyc_cases
    ADD CONSTRAINT kyc_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.kyc_cases
    ADD CONSTRAINT kyc_cases_record_key UNIQUE (record_id);

ALTER TABLE ONLY identity.kyc_documents
    ADD CONSTRAINT kyc_documents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.kyc_poa_submissions
    ADD CONSTRAINT kyc_poa_submissions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.kyc_profile_drafts
    ADD CONSTRAINT kyc_profile_drafts_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.kyc_profile_submissions
    ADD CONSTRAINT kyc_profile_submissions_pkey PRIMARY KEY (record_id);

ALTER TABLE ONLY identity.kyc_records
    ADD CONSTRAINT kyc_records_pkey PRIMARY KEY (id);

ALTER TABLE identity.kyc_records
    ADD CONSTRAINT kyc_reviewed_by_ck CHECK (((status = 'pending'::identity.kyc_status) OR ((reviewed_at IS NOT NULL) AND (reviewed_by IS NOT NULL) AND (btrim(reviewed_by) <> ''::text)))) NOT VALID;

ALTER TABLE ONLY identity.kyc_selfie_handoffs
    ADD CONSTRAINT kyc_selfie_handoffs_pkey PRIMARY KEY (token_sha256);

ALTER TABLE ONLY identity.kyc_selfies
    ADD CONSTRAINT kyc_selfies_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.location_consent_events
    ADD CONSTRAINT location_consent_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.mail_outbox
    ADD CONSTRAINT mail_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.mail_source_attempts
    ADD CONSTRAINT mail_source_attempts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.mfa_resets
    ADD CONSTRAINT mfa_resets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.navigator_session_projections
    ADD CONSTRAINT navigator_session_projections_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY identity.oauth_apps
    ADD CONSTRAINT oauth_apps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.oauth_apps
    ADD CONSTRAINT oauth_apps_client_id_key UNIQUE (client_id);

ALTER TABLE ONLY identity.oauth_apps
    ADD CONSTRAINT oauth_apps_developer_user_id_request_id_key UNIQUE (developer_user_id, request_id);

ALTER TABLE ONLY identity.oauth_apps
    ADD CONSTRAINT oauth_apps_developer_user_id_name_key_key UNIQUE (developer_user_id, name_key);

ALTER TABLE ONLY identity.oauth_codes
    ADD CONSTRAINT oauth_codes_pkey PRIMARY KEY (code_hash);

ALTER TABLE ONLY identity.oauth_tokens
    ADD CONSTRAINT oauth_tokens_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY identity.operation_identity_decisions
    ADD CONSTRAINT operation_identity_decisions_pkey PRIMARY KEY (service, kind, business_id);

ALTER TABLE ONLY identity.operation_identity_decisions
    ADD CONSTRAINT operation_identity_decisions_grant_id_key UNIQUE (grant_id);

ALTER TABLE ONLY identity.operator_read_audit
    ADD CONSTRAINT operator_read_audit_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.org_developer_role_changes
    ADD CONSTRAINT org_developer_role_changes_pkey PRIMARY KEY (org_id, request_id);

ALTER TABLE ONLY identity.org_developer_roles
    ADD CONSTRAINT org_developer_roles_pkey PRIMARY KEY (org_id, user_id);

ALTER TABLE ONLY identity.organization_history
    ADD CONSTRAINT organization_history_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.organizations
    ADD CONSTRAINT organizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.partner_applications
    ADD CONSTRAINT partner_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.password_reset_proofs
    ADD CONSTRAINT password_reset_proofs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.pay_step_up_mints
    ADD CONSTRAINT pay_step_up_mints_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.pay_step_up_proofs
    ADD CONSTRAINT pay_step_up_proofs_pkey PRIMARY KEY (proof_id);

ALTER TABLE ONLY identity.payee_search_audit
    ADD CONSTRAINT payee_search_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.profile_audit
    ADD CONSTRAINT profile_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.rank_state
    ADD CONSTRAINT rank_state_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.rank_thresholds
    ADD CONSTRAINT rank_thresholds_pkey PRIMARY KEY (rank);

ALTER TABLE ONLY identity.receive_contact_audit
    ADD CONSTRAINT receive_contact_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.receive_contacts
    ADD CONSTRAINT receive_contacts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.recovery_keys
    ADD CONSTRAINT recovery_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.recovery_keys
    ADD CONSTRAINT recovery_keys_user_material_key UNIQUE (user_id, public_material_hash);

ALTER TABLE ONLY identity.recovery_plans
    ADD CONSTRAINT recovery_plans_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.referral_activity
    ADD CONSTRAINT referral_activity_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.referral_codes
    ADD CONSTRAINT referral_codes_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.referral_codes
    ADD CONSTRAINT referral_codes_code_key UNIQUE (code);

ALTER TABLE ONLY identity.referral_edges
    ADD CONSTRAINT referral_edges_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.referral_lapses
    ADD CONSTRAINT referral_lapses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.referral_lapses
    ADD CONSTRAINT referral_lapses_edge_uq UNIQUE (user_id, referrer_id, attributed_at);

ALTER TABLE ONLY identity.referral_rebind_requests
    ADD CONSTRAINT referral_rebind_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.retired_handles
    ADD CONSTRAINT retired_handles_pkey PRIMARY KEY (handle);

ALTER TABLE ONLY identity.saved_recipient_commands
    ADD CONSTRAINT saved_recipient_commands_pkey PRIMARY KEY (owner_id, idempotency_key);

ALTER TABLE ONLY identity.saved_recipients
    ADD CONSTRAINT saved_recipients_pkey PRIMARY KEY (owner_id, recipient_id);

ALTER TABLE ONLY identity.security_factor_events
    ADD CONSTRAINT security_factor_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.security_factor_events
    ADD CONSTRAINT security_factor_events_notice_key_key UNIQUE (notice_key);

ALTER TABLE ONLY identity.self_freeze_links
    ADD CONSTRAINT self_freeze_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.session_revoke_receipts
    ADD CONSTRAINT session_revoke_receipts_pkey PRIMARY KEY (actor_id, client_request_id);

ALTER TABLE ONLY identity.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.sign_in_location_signals
    ADD CONSTRAINT sign_in_location_signals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.signin_address_failures
    ADD CONSTRAINT signin_address_failures_pkey PRIMARY KEY (address_hash);

ALTER TABLE ONLY identity.signin_challenges_used
    ADD CONSTRAINT signin_challenges_used_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY identity.signin_phones
    ADD CONSTRAINT signin_phones_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.signin_phones
    ADD CONSTRAINT signin_phones_phone_key UNIQUE (phone);

ALTER TABLE ONLY identity.signup_drafts
    ADD CONSTRAINT signup_drafts_pkey PRIMARY KEY (flow_id);

ALTER TABLE ONLY identity.social_flows
    ADD CONSTRAINT social_flows_pkey PRIMARY KEY (state_hash);

ALTER TABLE ONLY identity.social_identities
    ADD CONSTRAINT social_identities_pkey PRIMARY KEY (provider, subject);

ALTER TABLE ONLY identity.social_posts
    ADD CONSTRAINT social_posts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.staff_account_freezes
    ADD CONSTRAINT staff_account_freezes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.staff_change_audit
    ADD CONSTRAINT staff_change_audit_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.staff_invite_tokens
    ADD CONSTRAINT staff_invite_tokens_pkey PRIMARY KEY (token_hash);

ALTER TABLE ONLY identity.staff_members
    ADD CONSTRAINT staff_members_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.staff_members
    ADD CONSTRAINT staff_members_approval_id_key UNIQUE (approval_id);

ALTER TABLE ONLY identity.staff_members
    ADD CONSTRAINT staff_members_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY identity.step_up_audit
    ADD CONSTRAINT step_up_audit_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY identity.sub_account_features
    ADD CONSTRAINT sub_account_features_pkey PRIMARY KEY (sub_account_id, feature);

ALTER TABLE ONLY identity.sub_account_label_audit
    ADD CONSTRAINT sub_account_label_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.sub_accounts
    ADD CONSTRAINT sub_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.support_account_freezes
    ADD CONSTRAINT support_account_freezes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.support_account_freezes
    ADD CONSTRAINT support_account_freezes_ticket_id_restriction_version_key UNIQUE (ticket_id, restriction_version);

ALTER TABLE ONLY identity.support_recovery_cases
    ADD CONSTRAINT support_recovery_cases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.support_recovery_cases
    ADD CONSTRAINT support_recovery_cases_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY identity.support_recovery_cases
    ADD CONSTRAINT support_recovery_cases_opened_by_open_request_id_key UNIQUE (opened_by, open_request_id);

ALTER TABLE ONLY identity.support_withdrawal_freezes
    ADD CONSTRAINT support_withdrawal_freezes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.support_withdrawal_freezes
    ADD CONSTRAINT support_withdrawal_freezes_ticket_id_lock_id_key UNIQUE (ticket_id, lock_id);

ALTER TABLE ONLY identity.totp_pending_enrolments
    ADD CONSTRAINT totp_pending_enrolments_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.trading_checks
    ADD CONSTRAINT trading_checks_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.trading_checks
    ADD CONSTRAINT trading_checks_business_key_key UNIQUE (business_key);

ALTER TABLE ONLY identity.trading_restrictions
    ADD CONSTRAINT trading_restrictions_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.trusted_devices
    ADD CONSTRAINT trusted_devices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.user_phones
    ADD CONSTRAINT user_phones_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY identity.user_preference_receipts
    ADD CONSTRAINT user_preference_receipts_pkey PRIMARY KEY (user_id, client_request_id);

ALTER TABLE ONLY identity.user_preferences
    ADD CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id, namespace);

ALTER TABLE ONLY identity.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.waitlist_entries
    ADD CONSTRAINT waitlist_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.waitlist_releases
    ADD CONSTRAINT waitlist_releases_pkey PRIMARY KEY (entry_id);

ALTER TABLE ONLY identity.waitlist_waves
    ADD CONSTRAINT waitlist_waves_pkey PRIMARY KEY (id);

ALTER TABLE ONLY identity.wallet_identities
    ADD CONSTRAINT wallet_identities_pkey PRIMARY KEY (address);

ALTER TABLE ONLY identity.webauthn_challenges
    ADD CONSTRAINT webauthn_challenges_pkey PRIMARY KEY (challenge);

ALTER TABLE ONLY identity.xp_events
    ADD CONSTRAINT xp_events_pkey PRIMARY KEY (id);

CREATE INDEX account_appeal_events_appeal_idx ON identity.account_appeal_events USING btree (appeal_id, id);

CREATE UNIQUE INDEX account_appeals_request_uq ON identity.account_appeals USING btree (user_id, client_request_id);

CREATE UNIQUE INDEX account_appeals_one_open_uq ON identity.account_appeals USING btree (user_id, restriction_ref) WHERE (status = ANY (ARRAY['submitted'::text, 'in_review'::text]));

CREATE INDEX account_appeals_open_idx ON identity.account_appeals USING btree (created_at) WHERE (status = ANY (ARRAY['submitted'::text, 'in_review'::text]));

CREATE UNIQUE INDEX account_closures_client_idx ON identity.account_closures USING btree (user_id, client_request_id);

CREATE UNIQUE INDEX account_closures_one_open_idx ON identity.account_closures USING btree (user_id) WHERE (status = 'requested'::text);

CREATE INDEX account_closures_due_idx ON identity.account_closures USING btree (effective_at, id) WHERE (status = 'requested'::text);

CREATE UNIQUE INDEX account_limit_events_request_idx ON identity.account_limit_events USING btree (request_id) WHERE stored;

CREATE INDEX account_limit_events_user_idx ON identity.account_limit_events USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX account_security_locks_one_open_uq ON identity.account_security_locks USING btree (user_id) WHERE (state = 'locked'::text);

CREATE INDEX account_security_locks_user_idx ON identity.account_security_locks USING btree (user_id, locked_at DESC);

CREATE UNIQUE INDEX account_self_freezes_one_open_uq ON identity.account_self_freezes USING btree (user_id) WHERE (state = 'frozen'::text);

CREATE INDEX account_self_freezes_user_idx ON identity.account_self_freezes USING btree (user_id, since DESC);

CREATE INDEX account_self_freezes_unpublished_idx ON identity.account_self_freezes USING btree (since) WHERE (published_at IS NULL);

CREATE UNIQUE INDEX action_approval_votes_person_idx ON identity.action_approval_votes USING btree (approval_id, lower(approver_id));

CREATE UNIQUE INDEX action_approvals_operation_idx ON identity.action_approvals USING btree (operation_id);

CREATE INDEX action_approvals_status_exp_idx ON identity.action_approvals USING btree (status, expires_at);

CREATE INDEX affiliate_commission_accruals_beneficiary_idx ON identity.affiliate_commission_accruals USING btree (beneficiary_id, accrued_at DESC);

CREATE INDEX affiliate_commission_accruals_fee_event_idx ON identity.affiliate_commission_accruals USING btree (fee_event_id);

CREATE UNIQUE INDEX affiliate_commission_accruals_fee_event_hop_uq ON identity.affiliate_commission_accruals USING btree (fee_event_id, hop);

CREATE INDEX affiliate_commission_accruals_payout_due_idx ON identity.affiliate_commission_accruals USING btree (payout_next_attempt_at) WHERE (payout_status <> 'paid'::text);

CREATE INDEX affiliate_freezes_frozen_at_idx ON identity.affiliate_freezes USING btree (frozen_at DESC);

CREATE UNIQUE INDEX affiliate_share_hits_once_uidx ON identity.affiliate_share_hits USING btree (token, surface, session_key);

CREATE UNIQUE INDEX affiliate_share_tokens_active_referrer_uidx ON identity.affiliate_share_tokens USING btree (referrer_id) WHERE (revoked_at IS NULL);

CREATE INDEX affiliate_share_tokens_referrer_idx ON identity.affiliate_share_tokens USING btree (referrer_id, created_at DESC);

CREATE INDEX agent_key_approvals_user_created ON identity.agent_key_approvals USING btree (user_id, created_at DESC);

CREATE INDEX anti_phishing_audit_user_idx ON identity.anti_phishing_audit USING btree (user_id, at DESC);

CREATE UNIQUE INDEX api_key_action_audit_proof_uidx ON identity.api_key_action_audit USING btree (proof_id) WHERE (proof_id IS NOT NULL);

CREATE INDEX api_key_action_audit_user_idx ON identity.api_key_action_audit USING btree (user_id, created_at);

CREATE INDEX api_key_calls_key_called ON identity.api_key_calls USING btree (key_id, called_at DESC);

CREATE INDEX api_key_operator_revocations_user_idx ON identity.api_key_operator_revocations USING btree (user_id, revoked_at DESC);

CREATE INDEX api_key_request_nonces_expires_idx ON identity.api_key_request_nonces USING btree (expires_at);

CREATE UNIQUE INDEX api_key_rotation_requests_waiting_uq ON identity.api_key_rotation_requests USING btree (key_id) WHERE (status = 'waiting'::text);

CREATE UNIQUE INDEX api_keys_hash_idx ON identity.api_keys USING btree (key_hash);

CREATE INDEX api_keys_user_idx ON identity.api_keys USING btree (user_id, revoked);

CREATE INDEX api_keys_account_idx ON identity.api_keys USING btree (account_id) WHERE (account_id IS NOT NULL);

CREATE INDEX api_keys_user_lower_name_idx ON identity.api_keys USING btree (user_id, lower(name)) WHERE (revoked = false);

CREATE INDEX api_keys_org_idx ON identity.api_keys USING btree (org_id) WHERE (org_id IS NOT NULL);

CREATE UNIQUE INDEX api_keys_rotated_from_uq ON identity.api_keys USING btree (rotated_from) WHERE (rotated_from IS NOT NULL);

CREATE INDEX api_limit_audit_created_idx ON identity.api_limit_audit USING btree (created_at DESC);

CREATE UNIQUE INDEX api_limit_requests_request_uq ON identity.api_limit_requests USING btree (user_id, request_id);

CREATE UNIQUE INDEX api_limit_requests_waiting_uq ON identity.api_limit_requests USING btree (key_id) WHERE (status = 'waiting'::text);

CREATE INDEX api_limit_requests_user_idx ON identity.api_limit_requests USING btree (user_id, created_at DESC);

CREATE INDEX auth_flows_subject_idx ON identity.auth_flows USING btree (subject_hash, kind, created_at DESC);

CREATE INDEX auth_flows_user_open_idx ON identity.auth_flows USING btree (user_id) WHERE ((consumed_at IS NULL) AND (user_id IS NOT NULL));

CREATE UNIQUE INDEX auth_signing_keys_one_active_idx ON identity.auth_signing_keys USING btree (state) WHERE (state = 'active'::text);

CREATE INDEX blueprint_lifecycle_user_idx ON identity.blueprint_lifecycle USING btree (user_id);

CREATE UNIQUE INDEX compromise_cases_one_open_uq ON identity.compromise_cases USING btree (user_id) WHERE (state = 'open'::text);

CREATE INDEX compromise_cases_user_idx ON identity.compromise_cases USING btree (user_id, opened_at DESC);

CREATE INDEX contact_change_audit_user_idx ON identity.contact_change_audit USING btree (user_id, created_at);

CREATE INDEX contact_change_proofs_user_open_idx ON identity.contact_change_proofs USING btree (user_id, channel, created_at) WHERE (consumed_at IS NULL);

CREATE UNIQUE INDEX customer_detail_events_request_idx ON identity.customer_detail_events USING btree (request_id) WHERE stored;

CREATE INDEX customer_detail_events_user_idx ON identity.customer_detail_events USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX customer_detail_reviews_one_open_idx ON identity.customer_detail_reviews USING btree (user_id) WHERE (status = 'open'::text);

CREATE INDEX customer_detail_reviews_user_idx ON identity.customer_detail_reviews USING btree (user_id, requested_at DESC);

CREATE INDEX customer_step_ups_user_created_idx ON identity.customer_step_ups USING btree (user_id, created_at);

CREATE UNIQUE INDEX customer_step_ups_approval_uidx ON identity.customer_step_ups USING btree (approval_id) WHERE (approval_id IS NOT NULL);

CREATE UNIQUE INDEX customer_step_ups_webauthn_uidx ON identity.customer_step_ups USING btree (webauthn_challenge) WHERE (webauthn_challenge IS NOT NULL);

CREATE UNIQUE INDEX death_notices_one_confirmed_uq ON identity.death_notices USING btree (subject_user_id) WHERE (status = 'confirmed'::text);

CREATE INDEX death_notices_unpublished_idx ON identity.death_notices USING btree (created_at) WHERE ((created_published_at IS NULL) OR ((status = 'confirmed'::text) AND (confirmed_published_at IS NULL)));

CREATE INDEX developer_sandbox_keys_sandbox_idx ON identity.developer_sandbox_keys USING btree (sandbox_id);

CREATE UNIQUE INDEX developer_sandboxes_user_lower_name_idx ON identity.developer_sandboxes USING btree (user_id, lower(name));

CREATE INDEX device_authorisations_user_idx ON identity.device_authorisations USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX device_signing_keys_live_device_idx ON identity.device_signing_keys USING btree (trusted_device_id) WHERE (revoked_at IS NULL);

CREATE INDEX device_signing_keys_user_idx ON identity.device_signing_keys USING btree (user_id);

CREATE INDEX email_confirmation_attempts_user_created_idx ON identity.email_confirmation_attempts USING btree (user_id, created_at);

CREATE INDEX email_confirmation_audit_user_idx ON identity.email_confirmation_audit USING btree (user_id, created_at);

CREATE UNIQUE INDEX email_confirmation_proofs_code_hash_idx ON identity.email_confirmation_proofs USING btree (code_hash);

CREATE INDEX email_confirmation_proofs_user_open_idx ON identity.email_confirmation_proofs USING btree (user_id) WHERE (consumed_at IS NULL);

CREATE INDEX founder_control_audit_request_idx ON identity.founder_control_audit USING btree (request_id);

CREATE INDEX founder_session_scope_audit_user_idx ON identity.founder_session_scope_audit USING btree (user_id, created_at);

CREATE INDEX handle_audit_user_idx ON identity.handle_audit USING btree (user_id, created_at);

CREATE INDEX kyc_case_events_unpublished_idx ON identity.kyc_case_events USING btree (at) WHERE (published_at IS NULL);

CREATE INDEX kyc_cases_user_idx ON identity.kyc_cases USING btree (user_id, created_at DESC);

CREATE INDEX kyc_cases_previous_idx ON identity.kyc_cases USING btree (previous_case_id) WHERE (previous_case_id IS NOT NULL);

CREATE INDEX kyc_documents_user_idx ON identity.kyc_documents USING btree (user_id, created_at);

CREATE INDEX kyc_user_idx ON identity.kyc_records USING btree (user_id, status);

CREATE INDEX kyc_poa_submissions_user_idx ON identity.kyc_poa_submissions USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX kyc_poa_submissions_pending_once ON identity.kyc_poa_submissions USING btree (user_id, type, country, issued_on, file_sha256) WHERE (status = 'submitted'::text);

CREATE INDEX kyc_profile_submissions_user_idx ON identity.kyc_profile_submissions USING btree (user_id, submitted_at DESC);

CREATE INDEX kyc_selfie_handoffs_user_idx ON identity.kyc_selfie_handoffs USING btree (user_id, created_at DESC);

CREATE INDEX kyc_selfies_user_idx ON identity.kyc_selfies USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX kyc_selfies_provided_once ON identity.kyc_selfies USING btree (user_id) WHERE (status = 'provided'::text);

CREATE INDEX kyc_pending_idx ON identity.kyc_records USING btree (status, created_at);

CREATE INDEX location_consent_events_user_idx ON identity.location_consent_events USING btree (user_id, changed_at DESC, id DESC);

CREATE INDEX mail_outbox_pending_idx ON identity.mail_outbox USING btree (created_at) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX mail_outbox_dedupe_key_uq ON identity.mail_outbox USING btree (dedupe_key) WHERE (dedupe_key IS NOT NULL);

CREATE INDEX mail_source_attempts_door_source_created_idx ON identity.mail_source_attempts USING btree (door, source_hash, created_at);

CREATE UNIQUE INDEX mfa_resets_one_open_uq ON identity.mfa_resets USING btree (user_id) WHERE (state = ANY (ARRAY['code_sent'::text, 'waiting'::text]));

CREATE INDEX mfa_resets_user_idx ON identity.mfa_resets USING btree (user_id, created_at DESC);

CREATE INDEX oauth_apps_status_idx ON identity.oauth_apps USING btree (status, created_at);

CREATE INDEX oauth_tokens_code_idx ON identity.oauth_tokens USING btree (code_hash);

CREATE INDEX operator_read_audit_actor_idx ON identity.operator_read_audit USING btree (actor_id, created_at);

CREATE INDEX organization_history_org_idx ON identity.organization_history USING btree (org_id, at DESC);

CREATE UNIQUE INDEX organization_member_invites_pk ON identity.organization_member_invites USING btree (org_id, user_id);

CREATE INDEX organization_member_invites_user_idx ON identity.organization_member_invites USING btree (user_id);

CREATE UNIQUE INDEX organization_members_pk ON identity.organization_members USING btree (org_id, user_id);

CREATE INDEX organization_members_user_idx ON identity.organization_members USING btree (user_id);

CREATE INDEX organizations_created_by_idx ON identity.organizations USING btree (created_by);

CREATE UNIQUE INDEX partner_applications_one_live_uq ON identity.partner_applications USING btree (user_id) WHERE (state = ANY (ARRAY['submitted'::text, 'approved'::text]));

CREATE INDEX partner_applications_user_idx ON identity.partner_applications USING btree (user_id, created_at DESC);

CREATE INDEX partner_applications_queue_idx ON identity.partner_applications USING btree (created_at) WHERE (state = 'submitted'::text);

CREATE UNIQUE INDEX password_reset_proofs_code_hash_idx ON identity.password_reset_proofs USING btree (code_hash);

CREATE INDEX password_reset_proofs_user_open_idx ON identity.password_reset_proofs USING btree (user_id) WHERE (consumed_at IS NULL);

CREATE INDEX pay_step_up_mints_user_idx ON identity.pay_step_up_mints USING btree (user_id, created_at);

CREATE INDEX payee_search_audit_user_idx ON identity.payee_search_audit USING btree (user_id, created_at);

CREATE INDEX profile_audit_user_idx ON identity.profile_audit USING btree (user_id, created_at);

CREATE INDEX receive_contact_audit_user_idx ON identity.receive_contact_audit USING btree (user_id, created_at);

CREATE UNIQUE INDEX receive_contacts_user_target_uq ON identity.receive_contacts USING btree (user_id, channel, target);

CREATE UNIQUE INDEX receive_contacts_verified_uq ON identity.receive_contacts USING btree (channel, target) WHERE (verified_at IS NOT NULL);

CREATE INDEX recovery_keys_live_idx ON identity.recovery_keys USING btree (user_id) WHERE (revoked_at IS NULL);

CREATE INDEX referral_edges_referrer_idx ON identity.referral_edges USING btree (referrer_id, attributed_at DESC);

CREATE INDEX referral_lapses_user_idx ON identity.referral_lapses USING btree (user_id, lapsed_at DESC);

CREATE INDEX referral_lapses_lapsed_idx ON identity.referral_lapses USING btree (lapsed_at DESC);

CREATE UNIQUE INDEX referral_rebind_one_open_uq ON identity.referral_rebind_requests USING btree (user_id) WHERE (state = ANY (ARRAY['submitted'::text, 'under_review'::text]));

CREATE INDEX referral_rebind_user_idx ON identity.referral_rebind_requests USING btree (user_id, created_at DESC);

CREATE INDEX saved_recipients_owner_idx ON identity.saved_recipients USING btree (owner_id, updated_at DESC);

CREATE INDEX security_factor_events_unpublished_idx ON identity.security_factor_events USING btree (created_at) WHERE (published_at IS NULL);

CREATE INDEX security_factor_events_user_idx ON identity.security_factor_events USING btree (user_id);

CREATE INDEX security_factor_events_unreviewed_idx ON identity.security_factor_events USING btree (user_id) WHERE ((change = 'new_device'::text) AND (reviewed_at IS NULL));

CREATE INDEX security_factor_events_unreviewed_device_idx ON identity.security_factor_events USING btree (trusted_device_id) WHERE ((change = 'new_device'::text) AND (reviewed_at IS NULL));

CREATE UNIQUE INDEX self_freeze_links_token_uq ON identity.self_freeze_links USING btree (token_hash);

CREATE INDEX self_freeze_links_user_idx ON identity.self_freeze_links USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX sessions_refresh_idx ON identity.sessions USING btree (refresh_hash);

CREATE INDEX sessions_user_idx ON identity.sessions USING btree (user_id, revoked);

CREATE INDEX sign_in_location_signals_user_idx ON identity.sign_in_location_signals USING btree (user_id, at DESC);

CREATE INDEX signin_challenges_used_expires_idx ON identity.signin_challenges_used USING btree (expires_at);

CREATE UNIQUE INDEX social_identities_user_provider_idx ON identity.social_identities USING btree (user_id, provider);

CREATE UNIQUE INDEX social_posts_author_request_idx ON identity.social_posts USING btree (author_id, client_request_id);

CREATE INDEX social_posts_created_idx ON identity.social_posts USING btree (created_at DESC, id DESC);

CREATE INDEX staff_account_freezes_unpublished_idx ON identity.staff_account_freezes USING btree (recorded_at) WHERE (published_at IS NULL);

CREATE INDEX staff_change_audit_staff_idx ON identity.staff_change_audit USING btree (staff_id, occurred_at);

CREATE INDEX staff_invite_tokens_staff_idx ON identity.staff_invite_tokens USING btree (staff_id);

CREATE UNIQUE INDEX staff_members_email_uq ON identity.staff_members USING btree (email);

CREATE UNIQUE INDEX staff_members_user_uq ON identity.staff_members USING btree (user_id) WHERE (user_id IS NOT NULL);

CREATE INDEX step_up_audit_approval_idx ON identity.step_up_audit USING btree (approval_id, created_at);

CREATE INDEX sub_account_label_audit_sub_idx ON identity.sub_account_label_audit USING btree (sub_account_id, at DESC);

CREATE INDEX sub_accounts_parent_idx ON identity.sub_accounts USING btree (parent_user_id);

CREATE INDEX sub_accounts_parent_revoked_idx ON identity.sub_accounts USING btree (parent_user_id, revoked);

CREATE UNIQUE INDEX sub_accounts_parent_nickname_uq ON identity.sub_accounts USING btree (parent_user_id, lower(nickname)) WHERE (nickname IS NOT NULL);

CREATE INDEX support_account_freezes_user_idx ON identity.support_account_freezes USING btree (user_id, recorded_at DESC);

CREATE INDEX support_account_freezes_unpublished_idx ON identity.support_account_freezes USING btree (recorded_at) WHERE (published_at IS NULL);

CREATE UNIQUE INDEX support_recovery_cases_one_open_uq ON identity.support_recovery_cases USING btree (user_id) WHERE (state = ANY (ARRAY['open'::text, 'link_sent'::text]));

CREATE INDEX support_recovery_cases_user_idx ON identity.support_recovery_cases USING btree (user_id, created_at DESC);

CREATE INDEX support_withdrawal_freezes_user_idx ON identity.support_withdrawal_freezes USING btree (user_id, recorded_at DESC);

CREATE INDEX totp_pending_enrolments_expires_idx ON identity.totp_pending_enrolments USING btree (expires_at);

CREATE UNIQUE INDEX trusted_devices_user_key_live_idx ON identity.trusted_devices USING btree (user_id, device_key_hash) WHERE (removed_at IS NULL);

CREATE INDEX trusted_devices_user_idx ON identity.trusted_devices USING btree (user_id);

CREATE UNIQUE INDEX user_phones_phone_idx ON identity.user_phones USING btree (phone);

CREATE UNIQUE INDEX users_handle_idx ON identity.users USING btree (handle);

CREATE UNIQUE INDEX users_email_idx ON identity.users USING btree (email);

CREATE UNIQUE INDEX waitlist_entries_email_idx ON identity.waitlist_entries USING btree (email);

CREATE UNIQUE INDEX waitlist_entries_code_idx ON identity.waitlist_entries USING btree (referral_code);

CREATE UNIQUE INDEX waitlist_entries_position_idx ON identity.waitlist_entries USING btree ("position");

CREATE INDEX waitlist_entries_referred_by_idx ON identity.waitlist_entries USING btree (referred_by);

CREATE INDEX waitlist_entries_rank_idx ON identity.waitlist_entries USING btree (referred_count DESC, "position");

CREATE UNIQUE INDEX waitlist_releases_key_idx ON identity.waitlist_releases USING btree (release_key);

CREATE INDEX waitlist_releases_wave_idx ON identity.waitlist_releases USING btree (wave_id);

CREATE UNIQUE INDEX waitlist_waves_number_idx ON identity.waitlist_waves USING btree (wave_number);

CREATE INDEX wallet_identities_user_idx ON identity.wallet_identities USING btree (user_id);

CREATE INDEX webauthn_challenges_expires_idx ON identity.webauthn_challenges USING btree (expires_at);

CREATE UNIQUE INDEX xp_events_idempotency_idx ON identity.xp_events USING btree (idempotency_key);

CREATE INDEX xp_events_user_idx ON identity.xp_events USING btree (user_id, id);

CREATE TRIGGER account_limit_events_immutable BEFORE DELETE OR UPDATE ON identity.account_limit_events FOR EACH ROW EXECUTE FUNCTION identity.founder_control_history_immutable();

CREATE TRIGGER api_keys_mode_immutable BEFORE UPDATE OF mode ON identity.api_keys FOR EACH ROW EXECUTE FUNCTION identity.api_keys_mode_immutable();

CREATE TRIGGER customer_detail_events_immutable BEFORE DELETE OR UPDATE ON identity.customer_detail_events FOR EACH ROW EXECUTE FUNCTION identity.founder_control_history_immutable();

CREATE TRIGGER founder_control_audit_immutable BEFORE DELETE OR UPDATE ON identity.founder_control_audit FOR EACH ROW EXECUTE FUNCTION identity.founder_control_history_immutable();

CREATE TRIGGER founder_control_configuration_immutable BEFORE DELETE OR UPDATE ON identity.founder_control_configuration FOR EACH ROW EXECUTE FUNCTION identity.founder_control_history_immutable();

CREATE TRIGGER founder_control_requests_immutable BEFORE DELETE OR UPDATE ON identity.founder_control_requests FOR EACH ROW EXECUTE FUNCTION identity.founder_control_history_immutable();

CREATE TRIGGER founder_invites_used_immutable BEFORE DELETE OR UPDATE ON identity.founder_invites_used FOR EACH ROW EXECUTE FUNCTION identity.founder_invites_used_immutable();

CREATE TRIGGER operation_identity_decisions_immutable BEFORE DELETE OR UPDATE ON identity.operation_identity_decisions FOR EACH ROW EXECUTE FUNCTION identity.founder_control_history_immutable();

CREATE TRIGGER staff_account_freezes_append_only BEFORE DELETE OR UPDATE ON identity.staff_account_freezes FOR EACH ROW EXECUTE FUNCTION identity.staff_account_freezes_append_only();

CREATE TRIGGER sub_accounts_nickname_immutable BEFORE UPDATE ON identity.sub_accounts FOR EACH ROW EXECUTE FUNCTION identity.sub_accounts_nickname_immutable();

CREATE TRIGGER support_account_freezes_append_only BEFORE DELETE OR UPDATE ON identity.support_account_freezes FOR EACH ROW EXECUTE FUNCTION identity.support_account_freezes_append_only();

CREATE TRIGGER support_withdrawal_freezes_append_only BEFORE DELETE OR UPDATE ON identity.support_withdrawal_freezes FOR EACH ROW EXECUTE FUNCTION identity.support_withdrawal_freezes_append_only();

CREATE TRIGGER users_email_change_clears_verification BEFORE UPDATE OF email ON identity.users FOR EACH ROW EXECUTE FUNCTION identity.clear_email_verified_on_email_change();

CREATE TRIGGER users_email_change_consumes_proofs AFTER UPDATE OF email ON identity.users FOR EACH ROW EXECUTE FUNCTION identity.consume_email_proofs_on_email_change();

ALTER TABLE ONLY identity.profiles
    ADD CONSTRAINT profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_records
    ADD CONSTRAINT kyc_records_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.rank_state
    ADD CONSTRAINT rank_state_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.xp_events
    ADD CONSTRAINT xp_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.sessions
    ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_keys
    ADD CONSTRAINT api_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.sub_accounts
    ADD CONSTRAINT sub_accounts_parent_user_id_fkey FOREIGN KEY (parent_user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_documents
    ADD CONSTRAINT kyc_documents_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.totp_pending_enrolments
    ADD CONSTRAINT totp_pending_enrolments_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.waitlist_entries
    ADD CONSTRAINT waitlist_entries_referred_by_fk FOREIGN KEY (referred_by) REFERENCES identity.waitlist_entries(referral_code);

ALTER TABLE ONLY identity.api_keys
    ADD CONSTRAINT api_keys_account_id_fkey FOREIGN KEY (account_id) REFERENCES identity.sub_accounts(id);

ALTER TABLE ONLY identity.organizations
    ADD CONSTRAINT organizations_created_by_fkey FOREIGN KEY (created_by) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.organization_members
    ADD CONSTRAINT organization_members_org_id_fkey FOREIGN KEY (org_id) REFERENCES identity.organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.organization_members
    ADD CONSTRAINT organization_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.founder_operator_entitlements
    ADD CONSTRAINT founder_operator_entitlements_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.founder_control_requests
    ADD CONSTRAINT founder_control_requests_audit_id_fkey FOREIGN KEY (audit_id) REFERENCES identity.founder_control_audit(audit_id);

ALTER TABLE ONLY identity.auth_attempts
    ADD CONSTRAINT auth_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.founder_invites_used
    ADD CONSTRAINT founder_invites_used_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.api_key_request_nonces
    ADD CONSTRAINT api_key_request_nonces_key_id_fkey FOREIGN KEY (key_id) REFERENCES identity.api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.password_reset_proofs
    ADD CONSTRAINT password_reset_proofs_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.customer_step_ups
    ADD CONSTRAINT customer_step_ups_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.email_confirmation_proofs
    ADD CONSTRAINT email_confirmation_proofs_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.email_confirmation_attempts
    ADD CONSTRAINT email_confirmation_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.email_confirmation_audit
    ADD CONSTRAINT email_confirmation_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.saved_recipients
    ADD CONSTRAINT saved_recipients_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.saved_recipients
    ADD CONSTRAINT saved_recipients_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.saved_recipient_commands
    ADD CONSTRAINT saved_recipient_commands_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.payee_search_audit
    ADD CONSTRAINT payee_search_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.trading_restrictions
    ADD CONSTRAINT trading_restrictions_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.founder_session_scope_audit
    ADD CONSTRAINT founder_session_scope_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.user_preferences
    ADD CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.user_preference_receipts
    ADD CONSTRAINT user_preference_receipts_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.profile_audit
    ADD CONSTRAINT profile_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.contact_change_proofs
    ADD CONSTRAINT contact_change_proofs_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.contact_change_audit
    ADD CONSTRAINT contact_change_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.user_phones
    ADD CONSTRAINT user_phones_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.pay_step_up_proofs
    ADD CONSTRAINT pay_step_up_proofs_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.pay_step_up_mints
    ADD CONSTRAINT pay_step_up_mints_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.api_key_action_audit
    ADD CONSTRAINT api_key_action_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.account_closures
    ADD CONSTRAINT account_closures_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.auth_flows
    ADD CONSTRAINT auth_flows_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.mail_outbox
    ADD CONSTRAINT mail_outbox_flow_id_fkey FOREIGN KEY (flow_id) REFERENCES identity.auth_flows(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.social_identities
    ADD CONSTRAINT social_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.social_flows
    ADD CONSTRAINT social_flows_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.oauth_apps
    ADD CONSTRAINT oauth_apps_developer_user_id_fkey FOREIGN KEY (developer_user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.oauth_apps
    ADD CONSTRAINT oauth_apps_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.oauth_codes
    ADD CONSTRAINT oauth_codes_app_id_fkey FOREIGN KEY (app_id) REFERENCES identity.oauth_apps(id);

ALTER TABLE ONLY identity.oauth_codes
    ADD CONSTRAINT oauth_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.oauth_tokens
    ADD CONSTRAINT oauth_tokens_app_id_fkey FOREIGN KEY (app_id) REFERENCES identity.oauth_apps(id);

ALTER TABLE ONLY identity.oauth_tokens
    ADD CONSTRAINT oauth_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.oauth_tokens
    ADD CONSTRAINT oauth_tokens_code_hash_fkey FOREIGN KEY (code_hash) REFERENCES identity.oauth_codes(code_hash);

ALTER TABLE ONLY identity.account_self_freezes
    ADD CONSTRAINT account_self_freezes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.sub_account_features
    ADD CONSTRAINT sub_account_features_sub_account_id_fkey FOREIGN KEY (sub_account_id) REFERENCES identity.sub_accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_key_operator_revocations
    ADD CONSTRAINT api_key_operator_revocations_key_id_fkey FOREIGN KEY (key_id) REFERENCES identity.api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_key_operator_revocations
    ADD CONSTRAINT api_key_operator_revocations_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.organization_history
    ADD CONSTRAINT organization_history_org_id_fkey FOREIGN KEY (org_id) REFERENCES identity.organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.sub_account_label_audit
    ADD CONSTRAINT sub_account_label_audit_sub_account_id_fkey FOREIGN KEY (sub_account_id) REFERENCES identity.sub_accounts(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.signup_drafts
    ADD CONSTRAINT signup_drafts_flow_id_fkey FOREIGN KEY (flow_id) REFERENCES identity.auth_flows(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.anti_phishing_codes
    ADD CONSTRAINT anti_phishing_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.anti_phishing_audit
    ADD CONSTRAINT anti_phishing_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.account_tier_assignments
    ADD CONSTRAINT account_tier_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.api_key_create_requests
    ADD CONSTRAINT api_key_create_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_key_create_requests
    ADD CONSTRAINT api_key_create_requests_key_id_fkey FOREIGN KEY (key_id) REFERENCES identity.api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.account_security_locks
    ADD CONSTRAINT account_security_locks_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.referral_codes
    ADD CONSTRAINT referral_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.referral_rebind_requests
    ADD CONSTRAINT referral_rebind_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.referral_activity
    ADD CONSTRAINT referral_activity_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.waitlist_releases
    ADD CONSTRAINT waitlist_releases_entry_id_fkey FOREIGN KEY (entry_id) REFERENCES identity.waitlist_entries(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.waitlist_releases
    ADD CONSTRAINT waitlist_releases_wave_id_fkey FOREIGN KEY (wave_id) REFERENCES identity.waitlist_waves(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.trusted_devices
    ADD CONSTRAINT trusted_devices_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.sessions
    ADD CONSTRAINT sessions_trusted_device_id_fkey FOREIGN KEY (trusted_device_id) REFERENCES identity.trusted_devices(id) ON DELETE SET NULL;

ALTER TABLE ONLY identity.device_authorisations
    ADD CONSTRAINT device_authorisations_flow_id_fkey FOREIGN KEY (flow_id) REFERENCES identity.auth_flows(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.device_authorisations
    ADD CONSTRAINT device_authorisations_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.wallet_identities
    ADD CONSTRAINT wallet_identities_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.mfa_resets
    ADD CONSTRAINT mfa_resets_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.customer_details
    ADD CONSTRAINT customer_details_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.customer_detail_reviews
    ADD CONSTRAINT customer_detail_reviews_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.security_factor_events
    ADD CONSTRAINT security_factor_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.account_limit_overrides
    ADD CONSTRAINT account_limit_overrides_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.support_recovery_cases
    ADD CONSTRAINT support_recovery_cases_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.recovery_plans
    ADD CONSTRAINT recovery_plans_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.recovery_plans
    ADD CONSTRAINT recovery_plans_heir_user_id_fkey FOREIGN KEY (heir_user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.recovery_keys
    ADD CONSTRAINT recovery_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.death_notices
    ADD CONSTRAINT death_notices_subject_user_id_fkey FOREIGN KEY (subject_user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.kyc_cases
    ADD CONSTRAINT kyc_cases_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_cases
    ADD CONSTRAINT kyc_cases_record_id_fkey FOREIGN KEY (record_id) REFERENCES identity.kyc_records(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_cases
    ADD CONSTRAINT kyc_cases_previous_case_id_fkey FOREIGN KEY (previous_case_id) REFERENCES identity.kyc_cases(id) ON DELETE SET NULL;

ALTER TABLE ONLY identity.kyc_case_events
    ADD CONSTRAINT kyc_case_events_case_id_fkey FOREIGN KEY (case_id) REFERENCES identity.kyc_cases(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_capabilities
    ADD CONSTRAINT kyc_capabilities_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_capabilities
    ADD CONSTRAINT kyc_capabilities_case_id_fkey FOREIGN KEY (case_id) REFERENCES identity.kyc_cases(id) ON DELETE SET NULL;

ALTER TABLE ONLY identity.kyc_capability_events
    ADD CONSTRAINT kyc_capability_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_profile_drafts
    ADD CONSTRAINT kyc_profile_drafts_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_poa_submissions
    ADD CONSTRAINT kyc_poa_submissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_poa_submissions
    ADD CONSTRAINT kyc_poa_submissions_document_id_fkey FOREIGN KEY (document_id) REFERENCES identity.kyc_documents(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_selfies
    ADD CONSTRAINT kyc_selfies_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_selfies
    ADD CONSTRAINT kyc_selfies_document_id_fkey FOREIGN KEY (document_id) REFERENCES identity.kyc_documents(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_selfie_handoffs
    ADD CONSTRAINT kyc_selfie_handoffs_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_selfie_handoffs
    ADD CONSTRAINT kyc_selfie_handoffs_selfie_id_fkey FOREIGN KEY (selfie_id) REFERENCES identity.kyc_selfies(id) ON DELETE SET NULL;

ALTER TABLE ONLY identity.developer_sandboxes
    ADD CONSTRAINT developer_sandboxes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.developer_sandbox_keys
    ADD CONSTRAINT developer_sandbox_keys_api_key_id_fkey FOREIGN KEY (api_key_id) REFERENCES identity.api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.developer_sandbox_keys
    ADD CONSTRAINT developer_sandbox_keys_sandbox_id_fkey FOREIGN KEY (sandbox_id) REFERENCES identity.developer_sandboxes(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.handle_audit
    ADD CONSTRAINT handle_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.retired_handles
    ADD CONSTRAINT retired_handles_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.self_freeze_links
    ADD CONSTRAINT self_freeze_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.self_freeze_links
    ADD CONSTRAINT self_freeze_links_freeze_id_fkey FOREIGN KEY (freeze_id) REFERENCES identity.account_self_freezes(id) ON DELETE SET NULL;

ALTER TABLE ONLY identity.action_approval_votes
    ADD CONSTRAINT action_approval_votes_approval_id_fkey FOREIGN KEY (approval_id) REFERENCES identity.action_approvals(approval_id);

ALTER TABLE ONLY identity.account_appeals
    ADD CONSTRAINT account_appeals_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.account_appeal_events
    ADD CONSTRAINT account_appeal_events_appeal_id_fkey FOREIGN KEY (appeal_id) REFERENCES identity.account_appeals(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.affiliate_share_hits
    ADD CONSTRAINT affiliate_share_hits_token_fkey FOREIGN KEY (token) REFERENCES identity.affiliate_share_tokens(token) ON DELETE CASCADE;

ALTER TABLE ONLY identity.receive_contacts
    ADD CONSTRAINT receive_contacts_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.receive_contact_audit
    ADD CONSTRAINT receive_contact_audit_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.compromise_cases
    ADD CONSTRAINT compromise_cases_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.compromise_cases
    ADD CONSTRAINT compromise_cases_freeze_id_fkey FOREIGN KEY (freeze_id) REFERENCES identity.account_self_freezes(id);

ALTER TABLE ONLY identity.compromise_case_reviews
    ADD CONSTRAINT compromise_case_reviews_case_id_fkey FOREIGN KEY (case_id) REFERENCES identity.compromise_cases(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.compromise_case_notes
    ADD CONSTRAINT compromise_case_notes_case_id_fkey FOREIGN KEY (case_id) REFERENCES identity.compromise_cases(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.compromise_case_notes
    ADD CONSTRAINT compromise_case_notes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.security_factor_events
    ADD CONSTRAINT security_factor_events_trusted_device_id_fkey FOREIGN KEY (trusted_device_id) REFERENCES identity.trusted_devices(id) ON DELETE SET NULL;

ALTER TABLE ONLY identity.api_limit_requests
    ADD CONSTRAINT api_limit_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_limit_requests
    ADD CONSTRAINT api_limit_requests_key_id_fkey FOREIGN KEY (key_id) REFERENCES identity.api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.staff_members
    ADD CONSTRAINT staff_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.staff_invite_tokens
    ADD CONSTRAINT staff_invite_tokens_staff_id_fkey FOREIGN KEY (staff_id) REFERENCES identity.staff_members(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.support_withdrawal_freezes
    ADD CONSTRAINT support_withdrawal_freezes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.support_withdrawal_freezes
    ADD CONSTRAINT support_withdrawal_freezes_lock_id_fkey FOREIGN KEY (lock_id) REFERENCES identity.account_security_locks(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.agent_key_approvals
    ADD CONSTRAINT agent_key_approvals_key_id_fkey FOREIGN KEY (key_id) REFERENCES identity.api_keys(id);

ALTER TABLE ONLY identity.birth_dates
    ADD CONSTRAINT birth_dates_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.trading_checks
    ADD CONSTRAINT trading_checks_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_keys
    ADD CONSTRAINT api_keys_org_id_fkey FOREIGN KEY (org_id) REFERENCES identity.organizations(id);

ALTER TABLE ONLY identity.org_developer_roles
    ADD CONSTRAINT org_developer_roles_org_id_fkey FOREIGN KEY (org_id) REFERENCES identity.organizations(id);

ALTER TABLE ONLY identity.org_developer_role_changes
    ADD CONSTRAINT org_developer_role_changes_org_id_fkey FOREIGN KEY (org_id) REFERENCES identity.organizations(id);

ALTER TABLE ONLY identity.api_key_calls
    ADD CONSTRAINT api_key_calls_key_id_fkey FOREIGN KEY (key_id) REFERENCES identity.api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.partner_applications
    ADD CONSTRAINT partner_applications_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.signin_phones
    ADD CONSTRAINT signin_phones_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.handle_lookup_budget
    ADD CONSTRAINT handle_lookup_budget_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_key_rotation_requests
    ADD CONSTRAINT api_key_rotation_requests_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_key_rotation_requests
    ADD CONSTRAINT api_key_rotation_requests_key_id_fkey FOREIGN KEY (key_id) REFERENCES identity.api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.extra_controls
    ADD CONSTRAINT extra_controls_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.location_consent_events
    ADD CONSTRAINT location_consent_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.sign_in_location_signals
    ADD CONSTRAINT sign_in_location_signals_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.api_version_defaults
    ADD CONSTRAINT api_version_defaults_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.support_account_freezes
    ADD CONSTRAINT support_account_freezes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.staff_account_freezes
    ADD CONSTRAINT staff_account_freezes_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_profile_submissions
    ADD CONSTRAINT kyc_profile_submissions_record_id_fkey FOREIGN KEY (record_id) REFERENCES identity.kyc_records(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.kyc_profile_submissions
    ADD CONSTRAINT kyc_profile_submissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.blueprint_lifecycle
    ADD CONSTRAINT blueprint_lifecycle_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.organization_member_invites
    ADD CONSTRAINT organization_member_invites_org_id_fkey FOREIGN KEY (org_id) REFERENCES identity.organizations(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.organization_member_invites
    ADD CONSTRAINT organization_member_invites_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.organization_member_invites
    ADD CONSTRAINT organization_member_invites_invited_by_fkey FOREIGN KEY (invited_by) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.organization_member_invites
    ADD CONSTRAINT organization_member_invites_second_approver_id_fkey FOREIGN KEY (second_approver_id) REFERENCES identity.users(id);

ALTER TABLE ONLY identity.device_signing_keys
    ADD CONSTRAINT device_signing_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES identity.users(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.device_signing_keys
    ADD CONSTRAINT device_signing_keys_trusted_device_id_fkey FOREIGN KEY (trusted_device_id) REFERENCES identity.trusted_devices(id) ON DELETE CASCADE;

ALTER TABLE ONLY identity.customer_step_ups
    ADD CONSTRAINT customer_step_ups_device_key_id_fkey FOREIGN KEY (device_key_id) REFERENCES identity.device_signing_keys(id) ON DELETE SET NULL;

ALTER TABLE ONLY identity.social_posts
    ADD CONSTRAINT social_posts_author_id_fkey FOREIGN KEY (author_id) REFERENCES identity.users(id) ON DELETE CASCADE;
