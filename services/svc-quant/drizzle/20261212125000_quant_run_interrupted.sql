-- svc-quant: the whole database as of 23 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE FUNCTION quant.reject_alert_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.alert_immutable — an alert and its announced fills cannot be rewritten';
END;
$$;

CREATE FUNCTION quant.reject_claim_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.run_immutable — claim % cannot be rewritten', OLD.id;
END;
$$;

CREATE FUNCTION quant.reject_disclosure_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.disclosure_immutable — % rows cannot be rewritten', TG_TABLE_NAME;
END;
$$;

CREATE FUNCTION quant.reject_library_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.library_immutable — a listing, access row, clone or review cannot be rewritten';
END;
$$;

CREATE FUNCTION quant.reject_paper_run_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.run_immutable — paper run % cannot be rewritten', OLD.run_id;
END;
$$;

CREATE FUNCTION quant.reject_run_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quant.run_immutable — run % cannot be rewritten', OLD.id;
  END IF;
  IF OLD.finished_at IS NOT NULL OR OLD.outcome_code IS NOT NULL THEN
    RAISE EXCEPTION 'quant.run_immutable — run % cannot be rewritten', OLD.id;
  END IF;
  IF NEW.finished_at IS NULL OR NEW.outcome_code IS NULL THEN
    RAISE EXCEPTION 'quant.run_immutable — run % cannot be rewritten', OLD.id;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.scope_key IS DISTINCT FROM OLD.scope_key
     OR NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.strategy_id IS DISTINCT FROM OLD.strategy_id
     OR NEW.strategy_version IS DISTINCT FROM OLD.strategy_version
     OR NEW.started_at IS DISTINCT FROM OLD.started_at THEN
    RAISE EXCEPTION 'quant.run_immutable — run % cannot be rewritten', OLD.id;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION quant.reject_share_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'quant.share_immutable — share links cannot be deleted';
  END IF;
  IF NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.run_id IS DISTINCT FROM OLD.run_id
     OR NEW.seq IS DISTINCT FROM OLD.seq
     OR NEW.write_key IS DISTINCT FROM OLD.write_key
     OR NEW.token_hash IS DISTINCT FROM OLD.token_hash
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.revoked_at IS NOT NULL AND NEW.revoked_at IS DISTINCT FROM OLD.revoked_at) THEN
    RAISE EXCEPTION 'quant.share_immutable — a share link cannot be rewritten';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION quant.reject_strategy_version_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.strategy_version_immutable — version % of strategy % cannot be rewritten', OLD.version, OLD.strategy_id;
END;
$$;

CREATE FUNCTION quant.reject_support_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.support_audit_immutable — a support grant and its read rows cannot be rewritten';
END;
$$;

CREATE FUNCTION quant.reject_template_listing_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.template_immutable — listing row % of template % cannot be rewritten', OLD.seq, OLD.template_id;
END;
$$;

CREATE FUNCTION quant.reject_template_rewrite() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'quant.template_immutable — version % of template % cannot be rewritten', OLD.version, OLD.template_id;
END;
$$;

CREATE TABLE quant.alert_fills (
    alert_id text NOT NULL,
    run_id text NOT NULL,
    seq integer NOT NULL,
    event_id text NOT NULL,
    announced_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT alert_fills_seq_check CHECK ((seq >= 0))
);

CREATE TABLE quant.api_idempotency (
    account_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    request_hash text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT api_idempotency_idempotency_key_check CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 128))),
    CONSTRAINT api_idempotency_request_hash_check CHECK ((request_hash ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE quant.approval_policies (
    account_id uuid NOT NULL,
    required boolean NOT NULL,
    write_key text NOT NULL,
    actor uuid NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT approval_policies_write_key_check CHECK (((char_length(write_key) >= 1) AND (char_length(write_key) <= 256)))
);

CREATE TABLE quant.backtest_runs (
    account_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    symbol text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT backtest_runs_result_version_ck CHECK ((((result ->> 'strategyVersion'::text) ~ '^[0-9]+$'::text) AND (((result ->> 'strategyVersion'::text))::integer = strategy_version))),
    CONSTRAINT backtest_runs_version_positive_ck CHECK ((strategy_version >= 1))
);

CREATE TABLE quant.claims (
    id text NOT NULL,
    run_id text NOT NULL,
    user_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    pnl text NOT NULL,
    environment text NOT NULL,
    kind text NOT NULL,
    claim_label text NOT NULL,
    live boolean NOT NULL,
    simulated boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT claims_environment_ck CHECK ((environment = ANY (ARRAY['paper'::text, 'backtest'::text, 'shadow'::text]))),
    CONSTRAINT claims_key_len_ck CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 128))),
    CONSTRAINT claims_kind_ck CHECK ((kind = ANY (ARRAY['paper'::text, 'simulated'::text]))),
    CONSTRAINT claims_label_ck CHECK ((claim_label = ANY (ARRAY['Paper — not live performance'::text, 'Historical simulation — not a forecast'::text, 'Shadow — not live performance'::text]))),
    CONSTRAINT claims_live_ck CHECK (((live = false) AND (simulated = true))),
    CONSTRAINT claims_pnl_decimal_ck CHECK ((pnl ~ '^-?[0-9]+(\.[0-9]{1,18})?$'::text))
);

CREATE TABLE quant.compute_tiers (
    profile text NOT NULL,
    data_freshness_seconds numeric(18,0),
    priority_class numeric(18,0),
    published boolean NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT compute_tiers_data_freshness_seconds_check CHECK (((data_freshness_seconds IS NULL) OR (data_freshness_seconds >= (0)::numeric))),
    CONSTRAINT compute_tiers_priority_class_check CHECK (((priority_class IS NULL) OR (priority_class >= (0)::numeric))),
    CONSTRAINT compute_tiers_profile_check CHECK (((char_length(profile) >= 1) AND (char_length(profile) <= 80))),
    CONSTRAINT compute_tiers_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500)))
);

CREATE TABLE quant.disclosure_acceptances (
    account_id uuid NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    disclosure_version integer NOT NULL,
    accepted_at timestamp with time zone NOT NULL,
    write_key text NOT NULL,
    CONSTRAINT disclosure_acceptances_key_len_ck CHECK (((char_length(write_key) >= 1) AND (char_length(write_key) <= 256))),
    CONSTRAINT disclosure_acceptances_strategy_version_ck CHECK ((strategy_version >= 1))
);

CREATE TABLE quant.disclosure_versions (
    version integer NOT NULL,
    body text NOT NULL,
    reason text NOT NULL,
    published_by uuid NOT NULL,
    idempotency_key text NOT NULL,
    published_at timestamp with time zone NOT NULL,
    CONSTRAINT disclosure_versions_body_ck CHECK (((char_length(body) >= 1) AND (char_length(body) <= 20000))),
    CONSTRAINT disclosure_versions_key_len_ck CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 128))),
    CONSTRAINT disclosure_versions_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT disclosure_versions_version_ck CHECK ((version >= 1))
);

CREATE TABLE quant.gate_decisions (
    idempotency_key text NOT NULL,
    account_id uuid NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    decision text NOT NULL,
    criteria jsonb NOT NULL,
    run_ids jsonb NOT NULL,
    response jsonb NOT NULL,
    actor text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT gate_decisions_decision_check CHECK ((decision = ANY (ARRAY['approved'::text, 'rejected'::text]))),
    CONSTRAINT gate_decisions_strategy_version_check CHECK ((strategy_version >= 1))
);

CREATE TABLE quant.lake_capture_changes (
    id uuid NOT NULL,
    symbol text NOT NULL,
    capturing boolean NOT NULL,
    reason text NOT NULL,
    actor text NOT NULL,
    write_key text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT lake_capture_changes_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT lake_capture_changes_symbol_check CHECK (((char_length(symbol) >= 1) AND (char_length(symbol) <= 32))),
    CONSTRAINT lake_capture_changes_write_key_check CHECK (((char_length(write_key) >= 1) AND (char_length(write_key) <= 256)))
);

CREATE TABLE quant.lake_passes (
    symbol text NOT NULL,
    kind text NOT NULL,
    at timestamp with time zone NOT NULL,
    ok boolean NOT NULL,
    reason text,
    CONSTRAINT lake_passes_kind_check CHECK ((kind = ANY (ARRAY['tick'::text, 'book'::text, 'fill'::text]))),
    CONSTRAINT lake_passes_reason_check CHECK (((reason IS NULL) OR (char_length(reason) <= 200))),
    CONSTRAINT lake_passes_symbol_check CHECK (((char_length(symbol) >= 1) AND (char_length(symbol) <= 32)))
);

CREATE TABLE quant.lake_rows (
    source_key text NOT NULL,
    kind text NOT NULL,
    symbol text NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    payload jsonb NOT NULL,
    CONSTRAINT lake_rows_kind_check CHECK ((kind = ANY (ARRAY['tick'::text, 'book'::text, 'fill'::text]))),
    CONSTRAINT lake_rows_source_key_check CHECK (((char_length(source_key) >= 1) AND (char_length(source_key) <= 256))),
    CONSTRAINT lake_rows_symbol_check CHECK (((char_length(symbol) >= 1) AND (char_length(symbol) <= 32)))
);

CREATE TABLE quant.library_access (
    listing_id text NOT NULL,
    user_id uuid NOT NULL,
    action text NOT NULL,
    seq integer NOT NULL,
    actor uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    row_id bigint NOT NULL,
    CONSTRAINT library_access_action_check CHECK ((action = ANY (ARRAY['request'::text, 'grant'::text, 'revoke'::text]))),
    CONSTRAINT library_access_seq_check CHECK ((seq >= 0))
);

CREATE SEQUENCE quant.library_access_row_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE quant.library_access_row_id_seq OWNED BY quant.library_access.row_id;

CREATE TABLE quant.library_clones (
    strategy_id text NOT NULL,
    account_id uuid NOT NULL,
    listing_id text NOT NULL,
    source_version integer NOT NULL,
    cloned_at timestamp with time zone NOT NULL,
    CONSTRAINT library_clones_source_version_check CHECK ((source_version >= 1))
);

CREATE TABLE quant.library_dispute_resolutions (
    dispute_id text NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT library_dispute_resolutions_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500)))
);

CREATE TABLE quant.library_disputes (
    id text NOT NULL,
    listing_id text NOT NULL,
    seq integer NOT NULL,
    opened_by text NOT NULL,
    reason text NOT NULL,
    ticket_ref text NOT NULL,
    opened_at timestamp with time zone NOT NULL,
    row_id bigint NOT NULL,
    CONSTRAINT library_disputes_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT library_disputes_seq_check CHECK ((seq >= 0)),
    CONSTRAINT library_disputes_ticket_ref_check CHECK (((char_length(ticket_ref) >= 1) AND (char_length(ticket_ref) <= 120)))
);

CREATE SEQUENCE quant.library_disputes_row_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE quant.library_disputes_row_id_seq OWNED BY quant.library_disputes.row_id;

CREATE TABLE quant.library_listings (
    id text NOT NULL,
    seq bigint NOT NULL,
    owner_id uuid NOT NULL,
    write_key text NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    run_id text NOT NULL,
    title text NOT NULL,
    description text NOT NULL,
    tags text[] NOT NULL,
    visibility text NOT NULL,
    licence text NOT NULL,
    checklist_version text NOT NULL,
    listed_at timestamp with time zone NOT NULL,
    CONSTRAINT library_listings_description_check CHECK (((char_length(description) >= 1) AND (char_length(description) <= 4000))),
    CONSTRAINT library_listings_licence_check CHECK (((char_length(licence) >= 1) AND (char_length(licence) <= 200))),
    CONSTRAINT library_listings_strategy_version_check CHECK ((strategy_version >= 1)),
    CONSTRAINT library_listings_title_check CHECK (((char_length(title) >= 1) AND (char_length(title) <= 120))),
    CONSTRAINT library_listings_visibility_check CHECK ((visibility = ANY (ARRAY['open'::text, 'protected'::text, 'invite'::text])))
);

CREATE SEQUENCE quant.library_listings_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE quant.library_listings_seq_seq OWNED BY quant.library_listings.seq;

CREATE TABLE quant.library_moderation (
    listing_id text NOT NULL,
    seq integer NOT NULL,
    action text NOT NULL,
    actor text NOT NULL,
    reason text NOT NULL,
    at timestamp with time zone NOT NULL,
    row_id bigint NOT NULL,
    CONSTRAINT library_moderation_action_check CHECK ((action = ANY (ARRAY['hide'::text, 'unhide'::text, 'remove'::text]))),
    CONSTRAINT library_moderation_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT library_moderation_seq_check CHECK ((seq >= 0))
);

CREATE SEQUENCE quant.library_moderation_row_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE quant.library_moderation_row_id_seq OWNED BY quant.library_moderation.row_id;

CREATE TABLE quant.library_reviews (
    listing_id text NOT NULL,
    reviewer_id uuid NOT NULL,
    text text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT library_reviews_text_check CHECK (((char_length(text) >= 1) AND (char_length(text) <= 2000)))
);

CREATE TABLE quant.owner_criteria (
    name text NOT NULL,
    value text,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT owner_criteria_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500)))
);

CREATE TABLE quant.owner_criteria_audit (
    idempotency_key text NOT NULL,
    name text NOT NULL,
    value text,
    to_boot boolean NOT NULL,
    reason text NOT NULL,
    actor text NOT NULL,
    at timestamp with time zone NOT NULL
);

CREATE TABLE quant.paper_runs (
    run_id text NOT NULL,
    account_id uuid NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    cash text NOT NULL,
    holdings jsonb NOT NULL,
    feed text NOT NULL,
    fee_role text NOT NULL,
    slippage_bps text NOT NULL,
    delay_bars integer NOT NULL,
    started_at timestamp with time zone NOT NULL,
    CONSTRAINT paper_runs_cash_check CHECK ((cash ~ '^\d{1,18}(\.\d{1,18})?$'::text)),
    CONSTRAINT paper_runs_delay_bars_check CHECK (((delay_bars >= 0) AND (delay_bars <= 100))),
    CONSTRAINT paper_runs_fee_role_check CHECK ((fee_role = ANY (ARRAY['taker'::text, 'maker'::text]))),
    CONSTRAINT paper_runs_feed_check CHECK ((feed = 'own_venue'::text)),
    CONSTRAINT paper_runs_strategy_version_check CHECK ((strategy_version >= 1))
);

CREATE TABLE quant.quota_assignments (
    account_id uuid NOT NULL,
    profile text NOT NULL,
    reason text NOT NULL,
    assigned_by text NOT NULL,
    assigned_at timestamp with time zone NOT NULL,
    CONSTRAINT quota_assignments_profile_check CHECK (((char_length(profile) >= 1) AND (char_length(profile) <= 80))),
    CONSTRAINT quota_assignments_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500)))
);

CREATE TABLE quant.quota_audit (
    idempotency_key text NOT NULL,
    action text NOT NULL,
    request jsonb NOT NULL,
    response jsonb NOT NULL,
    reason text NOT NULL,
    actor text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT quota_audit_action_check CHECK ((action = ANY (ARRAY['set'::text, 'assign'::text, 'tier'::text, 'sandbox'::text])))
);

CREATE TABLE quant.quota_limits (
    profile text NOT NULL,
    resource text NOT NULL,
    limit_value numeric(18,0),
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT quota_limits_limit_value_check CHECK (((limit_value IS NULL) OR (limit_value >= (0)::numeric))),
    CONSTRAINT quota_limits_profile_check CHECK (((char_length(profile) >= 1) AND (char_length(profile) <= 80))),
    CONSTRAINT quota_limits_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500)))
);

CREATE TABLE quant.result_shares (
    account_id uuid NOT NULL,
    run_id text NOT NULL,
    seq integer NOT NULL,
    write_key text NOT NULL,
    token_hash text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT result_shares_hash_ck CHECK ((char_length(token_hash) = 64)),
    CONSTRAINT result_shares_key_ck CHECK (((char_length(write_key) >= 1) AND (char_length(write_key) <= 200))),
    CONSTRAINT result_shares_revoke_ck CHECK (((revoked_at IS NULL) OR (revoked_at >= created_at))),
    CONSTRAINT result_shares_seq_ck CHECK ((seq >= 0))
);

CREATE TABLE quant.run_labels (
    run_id text NOT NULL,
    user_id uuid NOT NULL,
    label text NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT run_labels_label_ck CHECK (((char_length(label) >= 1) AND (char_length(label) <= 80)))
);

CREATE TABLE quant.runs (
    id text NOT NULL,
    user_id uuid,
    scope_key text NOT NULL,
    idempotency_key text NOT NULL,
    kind text NOT NULL,
    strategy_id text,
    strategy_version integer,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone,
    outcome_code text,
    result jsonb,
    CONSTRAINT runs_finish_ck CHECK ((((finished_at IS NULL) AND (outcome_code IS NULL)) OR ((finished_at IS NOT NULL) AND (outcome_code IS NOT NULL) AND ((char_length(outcome_code) >= 1) AND (char_length(outcome_code) <= 128))))),
    CONSTRAINT runs_key_len_ck CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 128))),
    CONSTRAINT runs_kind_ck CHECK ((kind = ANY (ARRAY['backtest'::text, 'sandbox'::text, 'paper'::text]))),
    CONSTRAINT runs_result_size_ck CHECK (((result IS NULL) OR (octet_length((result)::text) <= 262144))),
    CONSTRAINT runs_scope_len_ck CHECK (((char_length(scope_key) >= 1) AND (char_length(scope_key) <= 128))),
    CONSTRAINT runs_version_ck CHECK (((strategy_version IS NULL) OR (strategy_version >= 1)))
);

CREATE TABLE quant.sandbox_limits (
    profile text NOT NULL,
    limit_name text NOT NULL,
    limit_value numeric(18,0),
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT sandbox_limits_limit_name_check CHECK ((limit_name = ANY (ARRAY['wall_clock_ms'::text, 'memory_bytes'::text, 'output_bytes'::text]))),
    CONSTRAINT sandbox_limits_limit_value_check CHECK (((limit_value IS NULL) OR (limit_value >= (0)::numeric))),
    CONSTRAINT sandbox_limits_profile_check CHECK (((char_length(profile) >= 1) AND (char_length(profile) <= 80))),
    CONSTRAINT sandbox_limits_reason_check CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500)))
);

CREATE TABLE quant.share_reads (
    bucket text NOT NULL,
    read_at timestamp with time zone NOT NULL,
    CONSTRAINT share_reads_bucket_ck CHECK (((char_length(bucket) >= 1) AND (char_length(bucket) <= 64)))
);

CREATE TABLE quant.strategies (
    id text NOT NULL,
    account_id uuid NOT NULL,
    client_strategy_id text NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    name text,
    folder text DEFAULT ''::text NOT NULL,
    description text DEFAULT ''::text NOT NULL,
    organised integer DEFAULT 0 NOT NULL,
    restores integer DEFAULT 0 NOT NULL,
    CONSTRAINT strategies_client_id_len_ck CHECK (((char_length(client_strategy_id) >= 1) AND (char_length(client_strategy_id) <= 128))),
    CONSTRAINT strategies_head_ck CHECK ((((name IS NULL) OR ((char_length(name) >= 1) AND (char_length(name) <= 128))) AND (char_length(folder) <= 40) AND (POSITION(('/'::text) IN (folder)) = 0) AND (char_length(description) <= 500) AND (organised >= 0) AND (restores >= 0)))
);

CREATE TABLE quant.strategy_alerts (
    id text NOT NULL,
    account_id uuid NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    template text NOT NULL,
    write_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT strategy_alerts_strategy_version_check CHECK ((strategy_version >= 1)),
    CONSTRAINT strategy_alerts_template_check CHECK (((char_length(template) >= 1) AND (char_length(template) <= 280)))
);

CREATE TABLE quant.strategy_approvals (
    id uuid NOT NULL,
    request_key text NOT NULL,
    account_id uuid NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    content_hash text NOT NULL,
    requester uuid NOT NULL,
    reviewer uuid,
    decision text NOT NULL,
    reason text DEFAULT ''::text NOT NULL,
    requested_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT strategy_approvals_check CHECK (((reviewer IS NULL) OR (reviewer <> requester))),
    CONSTRAINT strategy_approvals_check1 CHECK (((decision = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT strategy_approvals_content_hash_check CHECK ((content_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT strategy_approvals_decision_check CHECK ((decision = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT strategy_approvals_reason_check CHECK ((char_length(reason) <= 500)),
    CONSTRAINT strategy_approvals_request_key_check CHECK (((char_length(request_key) >= 1) AND (char_length(request_key) <= 256))),
    CONSTRAINT strategy_approvals_strategy_version_check CHECK ((strategy_version > 0))
);

CREATE TABLE quant.strategy_collaborators (
    strategy_id text NOT NULL,
    owner_id uuid NOT NULL,
    member_id uuid NOT NULL,
    role text NOT NULL,
    live_control boolean DEFAULT false NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT strategy_collaborators_check CHECK ((owner_id <> member_id)),
    CONSTRAINT strategy_collaborators_role_check CHECK ((role = ANY (ARRAY['view'::text, 'edit'::text])))
);

CREATE TABLE quant.strategy_edit_locks (
    strategy_id text NOT NULL,
    holder_id uuid NOT NULL,
    taken_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT strategy_edit_locks_check CHECK ((expires_at > taken_at))
);

CREATE TABLE quant.strategy_notify (
    account_id uuid NOT NULL,
    strategy_id text NOT NULL,
    channels jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE quant.strategy_risk (
    account_id uuid NOT NULL,
    strategy_id text NOT NULL,
    deposit_percent numeric(38,18),
    max_position_notional numeric(38,18),
    max_daily_loss numeric(38,18),
    equity_floor numeric(38,18),
    floor_policy text,
    trading_version integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT strategy_risk_policy_ck CHECK (((floor_policy IS NULL) OR (floor_policy = ANY (ARRAY['reduce_only'::text, 'close_out'::text])))),
    CONSTRAINT strategy_risk_version_ck CHECK (((trading_version IS NULL) OR (trading_version >= 1)))
);

CREATE TABLE quant.strategy_stages (
    decision_key text NOT NULL,
    account_id uuid NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    from_stage text NOT NULL,
    to_stage text NOT NULL,
    run_ids jsonb NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT strategy_stages_strategy_version_check CHECK ((strategy_version >= 1))
);

CREATE TABLE quant.strategy_versions (
    strategy_id text NOT NULL,
    version integer NOT NULL,
    name text NOT NULL,
    language text NOT NULL,
    source text NOT NULL,
    cash text NOT NULL,
    blocks jsonb NOT NULL,
    risk jsonb NOT NULL,
    environment text NOT NULL,
    kind text NOT NULL,
    claim_label text NOT NULL,
    live boolean NOT NULL,
    simulated boolean NOT NULL,
    created_at timestamp with time zone NOT NULL,
    modules jsonb,
    release_note text DEFAULT ''::text NOT NULL,
    CONSTRAINT strategy_versions_cash_decimal_ck CHECK ((cash ~ '^-?[0-9]+(\.[0-9]{1,18})?$'::text)),
    CONSTRAINT strategy_versions_claim_ck CHECK ((claim_label = ANY (ARRAY['Paper — not live performance'::text, 'Historical simulation — not a forecast'::text, 'Shadow — not live performance'::text]))),
    CONSTRAINT strategy_versions_environment_ck CHECK ((environment = ANY (ARRAY['paper'::text, 'backtest'::text, 'shadow'::text]))),
    CONSTRAINT strategy_versions_kind_ck CHECK ((kind = ANY (ARRAY['paper'::text, 'simulated'::text]))),
    CONSTRAINT strategy_versions_language_ck CHECK ((language = 'javascript'::text)),
    CONSTRAINT strategy_versions_live_ck CHECK (((live = false) AND (simulated = true))),
    CONSTRAINT strategy_versions_release_note_ck CHECK ((char_length(release_note) <= 2000)),
    CONSTRAINT strategy_versions_risk_decimal_ck CHECK (((jsonb_typeof(risk) = 'object'::text) AND ((risk ->> 'maxDrawdown'::text) ~ '^-?[0-9]+(\.[0-9]{1,18})?$'::text) AND ((risk ->> 'maxNotional'::text) ~ '^-?[0-9]+(\.[0-9]{1,18})?$'::text) AND ((risk ->> 'kill'::text) ~ '^-?[0-9]+(\.[0-9]{1,18})?$'::text))),
    CONSTRAINT strategy_versions_rules_ck CHECK (((jsonb_typeof(blocks) = 'array'::text) AND (((modules IS NULL) AND (jsonb_array_length(blocks) >= 1)) OR COALESCE(((modules IS NOT NULL) AND (jsonb_typeof(modules) = 'object'::text) AND (jsonb_array_length(blocks) = 0) AND ((modules ->> 'symbol'::text) <> ''::text) AND (((modules -> 'signal'::text) ->> 'fast'::text) ~ '^[1-9][0-9]{0,3}$'::text) AND (((modules -> 'signal'::text) ->> 'slow'::text) ~ '^[1-9][0-9]{0,3}$'::text) AND (((modules -> 'sizing'::text) ->> 'value'::text) ~ '^[0-9]+(\.[0-9]{1,18})?$'::text) AND ((((modules -> 'sizing'::text) ->> 'value'::text))::numeric > (0)::numeric)), false)))),
    CONSTRAINT strategy_versions_version_positive_ck CHECK ((version >= 1))
);

CREATE TABLE quant.support_grants (
    id text NOT NULL,
    strategy_id text NOT NULL,
    owner_id uuid NOT NULL,
    write_key text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT support_grants_check CHECK ((expires_at > created_at))
);

CREATE TABLE quant.support_reads (
    id text NOT NULL,
    strategy_id text NOT NULL,
    grant_id text,
    reader text NOT NULL,
    granted boolean NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE quant.template_listing (
    template_id text NOT NULL,
    seq integer NOT NULL,
    listed boolean NOT NULL,
    reason text NOT NULL,
    set_by uuid NOT NULL,
    idempotency_key text NOT NULL,
    set_at timestamp with time zone NOT NULL,
    CONSTRAINT template_listing_key_len_ck CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 128))),
    CONSTRAINT template_listing_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT template_listing_seq_ck CHECK ((seq >= 1))
);

CREATE TABLE quant.templates (
    template_id text NOT NULL,
    version integer NOT NULL,
    name text NOT NULL,
    description text NOT NULL,
    rules jsonb NOT NULL,
    release_note text NOT NULL,
    reason text NOT NULL,
    published_by uuid NOT NULL,
    idempotency_key text NOT NULL,
    published_at timestamp with time zone NOT NULL,
    CONSTRAINT templates_description_ck CHECK (((char_length(description) >= 1) AND (char_length(description) <= 1000))),
    CONSTRAINT templates_id_ck CHECK ((template_id ~ '^[a-z0-9][a-z0-9-]{1,47}$'::text)),
    CONSTRAINT templates_key_len_ck CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 128))),
    CONSTRAINT templates_name_ck CHECK (((char_length(name) >= 1) AND (char_length(name) <= 128))),
    CONSTRAINT templates_numbers_blank_ck CHECK (COALESCE(((jsonb_typeof(rules) = 'object'::text) AND (((rules -> 'signal'::text) ->> 'fast'::text) = ''::text) AND (((rules -> 'signal'::text) ->> 'slow'::text) = ''::text) AND (((rules -> 'sizing'::text) ->> 'value'::text) = ''::text) AND (((rules -> 'exit'::text) ->> 'stopLossPercent'::text) = ''::text) AND (((rules -> 'exit'::text) ->> 'takeProfitPercent'::text) = ''::text)), false)),
    CONSTRAINT templates_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT templates_release_note_ck CHECK (((char_length(release_note) >= 1) AND (char_length(release_note) <= 1000))),
    CONSTRAINT templates_version_ck CHECK ((version >= 1))
);

CREATE TABLE quant.write_receipts (
    account_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    operation text NOT NULL,
    response jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT write_receipts_key_len_ck CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 128))),
    CONSTRAINT write_receipts_operation_ck CHECK ((operation = ANY (ARRAY['create'::text, 'revise'::text, 'delete'::text, 'backtest'::text, 'organise'::text, 'restore'::text])))
);

ALTER TABLE ONLY quant.library_access ALTER COLUMN row_id SET DEFAULT nextval('quant.library_access_row_id_seq'::regclass);

ALTER TABLE ONLY quant.library_disputes ALTER COLUMN row_id SET DEFAULT nextval('quant.library_disputes_row_id_seq'::regclass);

ALTER TABLE ONLY quant.library_listings ALTER COLUMN seq SET DEFAULT nextval('quant.library_listings_seq_seq'::regclass);

ALTER TABLE ONLY quant.library_moderation ALTER COLUMN row_id SET DEFAULT nextval('quant.library_moderation_row_id_seq'::regclass);

ALTER TABLE ONLY quant.alert_fills
    ADD CONSTRAINT alert_fills_pkey PRIMARY KEY (alert_id, run_id, seq);

ALTER TABLE ONLY quant.api_idempotency
    ADD CONSTRAINT api_idempotency_pkey PRIMARY KEY (account_id, idempotency_key);

ALTER TABLE ONLY quant.approval_policies
    ADD CONSTRAINT approval_policies_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY quant.backtest_runs
    ADD CONSTRAINT backtest_runs_pkey PRIMARY KEY (account_id, idempotency_key);

ALTER TABLE ONLY quant.claims
    ADD CONSTRAINT claims_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.claims
    ADD CONSTRAINT claims_run_id_key UNIQUE (run_id);

ALTER TABLE ONLY quant.compute_tiers
    ADD CONSTRAINT compute_tiers_pkey PRIMARY KEY (profile);

ALTER TABLE ONLY quant.disclosure_acceptances
    ADD CONSTRAINT disclosure_acceptances_pkey PRIMARY KEY (account_id, strategy_id, strategy_version, disclosure_version);

ALTER TABLE ONLY quant.disclosure_versions
    ADD CONSTRAINT disclosure_versions_pkey PRIMARY KEY (version);

ALTER TABLE ONLY quant.gate_decisions
    ADD CONSTRAINT gate_decisions_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY quant.lake_capture_changes
    ADD CONSTRAINT lake_capture_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.lake_capture_changes
    ADD CONSTRAINT lake_capture_changes_write_key_key UNIQUE (write_key);

ALTER TABLE ONLY quant.lake_passes
    ADD CONSTRAINT lake_passes_pkey PRIMARY KEY (symbol, kind, at);

ALTER TABLE ONLY quant.lake_rows
    ADD CONSTRAINT lake_rows_pkey PRIMARY KEY (source_key);

ALTER TABLE ONLY quant.library_access
    ADD CONSTRAINT library_access_pkey PRIMARY KEY (listing_id, user_id, action, seq);

ALTER TABLE ONLY quant.library_access
    ADD CONSTRAINT library_access_row_id_key UNIQUE (row_id);

ALTER TABLE ONLY quant.library_clones
    ADD CONSTRAINT library_clones_pkey PRIMARY KEY (strategy_id);

ALTER TABLE ONLY quant.library_dispute_resolutions
    ADD CONSTRAINT library_dispute_resolutions_pkey PRIMARY KEY (dispute_id);

ALTER TABLE ONLY quant.library_disputes
    ADD CONSTRAINT library_disputes_listing_id_seq_key UNIQUE (listing_id, seq);

ALTER TABLE ONLY quant.library_disputes
    ADD CONSTRAINT library_disputes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.library_disputes
    ADD CONSTRAINT library_disputes_row_id_key UNIQUE (row_id);

ALTER TABLE ONLY quant.library_listings
    ADD CONSTRAINT library_listings_owner_id_write_key_key UNIQUE (owner_id, write_key);

ALTER TABLE ONLY quant.library_listings
    ADD CONSTRAINT library_listings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.library_listings
    ADD CONSTRAINT library_listings_seq_key UNIQUE (seq);

ALTER TABLE ONLY quant.library_moderation
    ADD CONSTRAINT library_moderation_pkey PRIMARY KEY (listing_id, seq);

ALTER TABLE ONLY quant.library_moderation
    ADD CONSTRAINT library_moderation_row_id_key UNIQUE (row_id);

ALTER TABLE ONLY quant.library_reviews
    ADD CONSTRAINT library_reviews_pkey PRIMARY KEY (listing_id, reviewer_id);

ALTER TABLE ONLY quant.owner_criteria_audit
    ADD CONSTRAINT owner_criteria_audit_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY quant.owner_criteria
    ADD CONSTRAINT owner_criteria_pkey PRIMARY KEY (name);

ALTER TABLE ONLY quant.paper_runs
    ADD CONSTRAINT paper_runs_pkey PRIMARY KEY (run_id);

ALTER TABLE ONLY quant.quota_assignments
    ADD CONSTRAINT quota_assignments_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY quant.quota_audit
    ADD CONSTRAINT quota_audit_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY quant.quota_limits
    ADD CONSTRAINT quota_limits_pkey PRIMARY KEY (profile, resource);

ALTER TABLE ONLY quant.result_shares
    ADD CONSTRAINT result_shares_pkey PRIMARY KEY (account_id, write_key);

ALTER TABLE ONLY quant.run_labels
    ADD CONSTRAINT run_labels_pkey PRIMARY KEY (run_id);

ALTER TABLE ONLY quant.runs
    ADD CONSTRAINT runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.sandbox_limits
    ADD CONSTRAINT sandbox_limits_pkey PRIMARY KEY (profile, limit_name);

ALTER TABLE ONLY quant.strategies
    ADD CONSTRAINT strategies_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.strategy_alerts
    ADD CONSTRAINT strategy_alerts_account_id_write_key_key UNIQUE (account_id, write_key);

ALTER TABLE ONLY quant.strategy_alerts
    ADD CONSTRAINT strategy_alerts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.strategy_approvals
    ADD CONSTRAINT strategy_approvals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.strategy_approvals
    ADD CONSTRAINT strategy_approvals_request_key_key UNIQUE (request_key);

ALTER TABLE ONLY quant.strategy_collaborators
    ADD CONSTRAINT strategy_collaborators_pkey PRIMARY KEY (strategy_id, member_id);

ALTER TABLE ONLY quant.strategy_edit_locks
    ADD CONSTRAINT strategy_edit_locks_pkey PRIMARY KEY (strategy_id);

ALTER TABLE ONLY quant.strategy_notify
    ADD CONSTRAINT strategy_notify_pkey PRIMARY KEY (account_id, strategy_id);

ALTER TABLE ONLY quant.strategy_risk
    ADD CONSTRAINT strategy_risk_pkey PRIMARY KEY (account_id, strategy_id);

ALTER TABLE ONLY quant.strategy_stages
    ADD CONSTRAINT strategy_stages_pkey PRIMARY KEY (decision_key);

ALTER TABLE ONLY quant.strategy_versions
    ADD CONSTRAINT strategy_versions_pkey PRIMARY KEY (strategy_id, version);

ALTER TABLE ONLY quant.support_grants
    ADD CONSTRAINT support_grants_owner_id_write_key_key UNIQUE (owner_id, write_key);

ALTER TABLE ONLY quant.support_grants
    ADD CONSTRAINT support_grants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.support_reads
    ADD CONSTRAINT support_reads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quant.template_listing
    ADD CONSTRAINT template_listing_pkey PRIMARY KEY (template_id, seq);

ALTER TABLE ONLY quant.templates
    ADD CONSTRAINT templates_pkey PRIMARY KEY (template_id, version);

ALTER TABLE ONLY quant.write_receipts
    ADD CONSTRAINT write_receipts_pkey PRIMARY KEY (account_id, idempotency_key);

CREATE UNIQUE INDEX claims_user_key_idx ON quant.claims USING btree (user_id, idempotency_key);

CREATE UNIQUE INDEX disclosure_versions_key_idx ON quant.disclosure_versions USING btree (idempotency_key);

CREATE INDEX gate_decisions_version_idx ON quant.gate_decisions USING btree (account_id, strategy_id, strategy_version, at);

CREATE INDEX lake_capture_changes_symbol_idx ON quant.lake_capture_changes USING btree (symbol, at DESC);

CREATE INDEX lake_rows_kind_symbol_idx ON quant.lake_rows USING btree (kind, symbol, observed_at DESC);

CREATE INDEX library_clones_listing_idx ON quant.library_clones USING btree (listing_id, account_id);

CREATE INDEX library_listings_owner_idx ON quant.library_listings USING btree (owner_id, seq);

CREATE INDEX paper_runs_account_idx ON quant.paper_runs USING btree (account_id, strategy_id, started_at);

CREATE UNIQUE INDEX result_shares_hash_idx ON quant.result_shares USING btree (token_hash);

CREATE UNIQUE INDEX result_shares_one_active_idx ON quant.result_shares USING btree (account_id, run_id) WHERE (revoked_at IS NULL);

CREATE INDEX runs_open_idx ON quant.runs USING btree (user_id) WHERE (finished_at IS NULL);

CREATE UNIQUE INDEX runs_scope_key_idx ON quant.runs USING btree (scope_key, idempotency_key) WHERE (outcome_code IS DISTINCT FROM 'interrupted'::text);

CREATE INDEX runs_started_idx ON quant.runs USING btree (started_at, id);

CREATE INDEX runs_user_finished_idx ON quant.runs USING btree (user_id, finished_at);

CREATE INDEX share_reads_bucket_idx ON quant.share_reads USING btree (bucket, read_at);

CREATE UNIQUE INDEX strategies_account_client_idx ON quant.strategies USING btree (account_id, client_strategy_id);

CREATE INDEX strategies_account_live_idx ON quant.strategies USING btree (account_id, created_at, id) WHERE (deleted_at IS NULL);

CREATE INDEX strategy_alerts_account_idx ON quant.strategy_alerts USING btree (account_id, strategy_id, created_at);

CREATE INDEX strategy_approvals_strategy_idx ON quant.strategy_approvals USING btree (strategy_id, requested_at DESC);

CREATE INDEX strategy_collaborators_member_idx ON quant.strategy_collaborators USING btree (member_id);

CREATE UNIQUE INDEX strategy_stages_once_idx ON quant.strategy_stages USING btree (account_id, strategy_id, strategy_version, to_stage);

CREATE INDEX support_reads_strategy_idx ON quant.support_reads USING btree (strategy_id, read_at);

CREATE UNIQUE INDEX template_listing_key_idx ON quant.template_listing USING btree (idempotency_key);

CREATE UNIQUE INDEX templates_key_idx ON quant.templates USING btree (idempotency_key);

CREATE TRIGGER alert_fills_insert_only BEFORE DELETE OR UPDATE ON quant.alert_fills FOR EACH ROW EXECUTE FUNCTION quant.reject_alert_rewrite();

CREATE TRIGGER claims_immutable BEFORE DELETE OR UPDATE ON quant.claims FOR EACH ROW EXECUTE FUNCTION quant.reject_claim_mutation();

CREATE TRIGGER disclosure_acceptances_append_only BEFORE DELETE OR UPDATE ON quant.disclosure_acceptances FOR EACH ROW EXECUTE FUNCTION quant.reject_disclosure_rewrite();

CREATE TRIGGER disclosure_versions_append_only BEFORE DELETE OR UPDATE ON quant.disclosure_versions FOR EACH ROW EXECUTE FUNCTION quant.reject_disclosure_rewrite();

CREATE TRIGGER library_access_insert_only BEFORE DELETE OR UPDATE ON quant.library_access FOR EACH ROW EXECUTE FUNCTION quant.reject_library_rewrite();

CREATE TRIGGER library_dispute_resolutions_insert_only BEFORE DELETE OR UPDATE ON quant.library_dispute_resolutions FOR EACH ROW EXECUTE FUNCTION quant.reject_library_rewrite();

CREATE TRIGGER library_disputes_insert_only BEFORE DELETE OR UPDATE ON quant.library_disputes FOR EACH ROW EXECUTE FUNCTION quant.reject_library_rewrite();

CREATE TRIGGER library_listings_insert_only BEFORE DELETE OR UPDATE ON quant.library_listings FOR EACH ROW EXECUTE FUNCTION quant.reject_library_rewrite();

CREATE TRIGGER library_moderation_insert_only BEFORE DELETE OR UPDATE ON quant.library_moderation FOR EACH ROW EXECUTE FUNCTION quant.reject_library_rewrite();

CREATE TRIGGER paper_runs_insert_only BEFORE DELETE OR UPDATE ON quant.paper_runs FOR EACH ROW EXECUTE FUNCTION quant.reject_paper_run_rewrite();

CREATE TRIGGER result_shares_revoke_only BEFORE DELETE OR UPDATE ON quant.result_shares FOR EACH ROW EXECUTE FUNCTION quant.reject_share_rewrite();

CREATE TRIGGER runs_finish_once BEFORE DELETE OR UPDATE ON quant.runs FOR EACH ROW EXECUTE FUNCTION quant.reject_run_rewrite();

CREATE TRIGGER strategy_alerts_insert_only BEFORE DELETE OR UPDATE ON quant.strategy_alerts FOR EACH ROW EXECUTE FUNCTION quant.reject_alert_rewrite();

CREATE TRIGGER strategy_versions_immutable BEFORE DELETE OR UPDATE ON quant.strategy_versions FOR EACH ROW EXECUTE FUNCTION quant.reject_strategy_version_mutation();

CREATE TRIGGER support_grants_insert_only BEFORE DELETE OR UPDATE ON quant.support_grants FOR EACH ROW EXECUTE FUNCTION quant.reject_support_rewrite();

CREATE TRIGGER support_reads_insert_only BEFORE DELETE OR UPDATE ON quant.support_reads FOR EACH ROW EXECUTE FUNCTION quant.reject_support_rewrite();

CREATE TRIGGER template_listing_append_only BEFORE DELETE OR UPDATE ON quant.template_listing FOR EACH ROW EXECUTE FUNCTION quant.reject_template_listing_rewrite();

CREATE TRIGGER templates_append_only BEFORE DELETE OR UPDATE ON quant.templates FOR EACH ROW EXECUTE FUNCTION quant.reject_template_rewrite();

ALTER TABLE ONLY quant.alert_fills
    ADD CONSTRAINT alert_fills_alert_id_fkey FOREIGN KEY (alert_id) REFERENCES quant.strategy_alerts(id);

ALTER TABLE ONLY quant.claims
    ADD CONSTRAINT claims_run_id_fkey FOREIGN KEY (run_id) REFERENCES quant.runs(id);

ALTER TABLE ONLY quant.disclosure_acceptances
    ADD CONSTRAINT disclosure_acceptances_disclosure_version_fkey FOREIGN KEY (disclosure_version) REFERENCES quant.disclosure_versions(version);

ALTER TABLE ONLY quant.library_access
    ADD CONSTRAINT library_access_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES quant.library_listings(id);

ALTER TABLE ONLY quant.library_clones
    ADD CONSTRAINT library_clones_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES quant.library_listings(id);

ALTER TABLE ONLY quant.library_clones
    ADD CONSTRAINT library_clones_strategy_id_fkey FOREIGN KEY (strategy_id) REFERENCES quant.strategies(id);

ALTER TABLE ONLY quant.library_dispute_resolutions
    ADD CONSTRAINT library_dispute_resolutions_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES quant.library_disputes(id);

ALTER TABLE ONLY quant.library_disputes
    ADD CONSTRAINT library_disputes_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES quant.library_listings(id);

ALTER TABLE ONLY quant.library_listings
    ADD CONSTRAINT library_listings_strategy_id_fkey FOREIGN KEY (strategy_id) REFERENCES quant.strategies(id);

ALTER TABLE ONLY quant.library_moderation
    ADD CONSTRAINT library_moderation_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES quant.library_listings(id);

ALTER TABLE ONLY quant.library_reviews
    ADD CONSTRAINT library_reviews_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES quant.library_listings(id);

ALTER TABLE ONLY quant.paper_runs
    ADD CONSTRAINT paper_runs_run_id_fkey FOREIGN KEY (run_id) REFERENCES quant.runs(id);

ALTER TABLE ONLY quant.result_shares
    ADD CONSTRAINT result_shares_run_id_fkey FOREIGN KEY (run_id) REFERENCES quant.runs(id);

ALTER TABLE ONLY quant.run_labels
    ADD CONSTRAINT run_labels_run_id_fkey FOREIGN KEY (run_id) REFERENCES quant.runs(id);

ALTER TABLE ONLY quant.strategy_approvals
    ADD CONSTRAINT strategy_approvals_strategy_id_fkey FOREIGN KEY (strategy_id) REFERENCES quant.strategies(id);

ALTER TABLE ONLY quant.strategy_collaborators
    ADD CONSTRAINT strategy_collaborators_strategy_id_fkey FOREIGN KEY (strategy_id) REFERENCES quant.strategies(id);

ALTER TABLE ONLY quant.strategy_edit_locks
    ADD CONSTRAINT strategy_edit_locks_strategy_id_fkey FOREIGN KEY (strategy_id) REFERENCES quant.strategies(id);

ALTER TABLE ONLY quant.strategy_stages
    ADD CONSTRAINT strategy_stages_decision_key_fkey FOREIGN KEY (decision_key) REFERENCES quant.gate_decisions(idempotency_key);

ALTER TABLE ONLY quant.strategy_versions
    ADD CONSTRAINT strategy_versions_strategy_id_fkey FOREIGN KEY (strategy_id) REFERENCES quant.strategies(id);

ALTER TABLE ONLY quant.support_grants
    ADD CONSTRAINT support_grants_strategy_id_fkey FOREIGN KEY (strategy_id) REFERENCES quant.strategies(id);

ALTER TABLE ONLY quant.support_reads
    ADD CONSTRAINT support_reads_grant_id_fkey FOREIGN KEY (grant_id) REFERENCES quant.support_grants(id);

ALTER TABLE ONLY quant.support_reads
    ADD CONSTRAINT support_reads_strategy_id_fkey FOREIGN KEY (strategy_id) REFERENCES quant.strategies(id);
