-- svc-agents: the whole database as of 49 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE agents.action_kind AS ENUM (
    'session_open',
    'session_close',
    'completion',
    'embedding',
    'tool_call',
    'usage_settlement'
);

CREATE TYPE agents.action_status AS ENUM (
    'executed',
    'refused',
    'failed'
);

CREATE TYPE agents.session_status AS ENUM (
    'open',
    'closed'
);

CREATE FUNCTION agents.agent_actions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'agent_actions is append-only: % is not permitted (Agentic Law, §8.2)', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION agents.agent_fleet_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'agent_fleet_audit is append-only: % is not permitted', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION agents.agent_log_reads_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'agent_log_reads is append-only: % is not permitted', TG_OP
    USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION agents.own_agent_versions_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'agents.own.version_immutable' USING ERRCODE = 'check_violation';
END;
$$;

CREATE FUNCTION agents.usage_records_reject_sealed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  sealed timestamptz;
BEGIN
  SELECT w."sealed_at" INTO sealed
    FROM "agents"."usage_windows" w
   WHERE w."session_id" = NEW."session_id" AND w."window_id" = NEW."window_id"
   FOR UPDATE;

  IF sealed IS NOT NULL THEN
    RAISE EXCEPTION 'usage window % for session % was settled at % and accepts no further usage',
      NEW."window_id", NEW."session_id", sealed
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE FUNCTION agents.usage_windows_seal_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF OLD."sealed_at" IS NOT NULL AND (
       NEW."sealed_at" IS DISTINCT FROM OLD."sealed_at"
    OR NEW."charged_amount" IS DISTINCT FROM OLD."charged_amount"
    OR NEW."charged_asset" IS DISTINCT FROM OLD."charged_asset"
    OR NEW."charge_key" IS DISTINCT FROM OLD."charge_key"
  ) THEN
    RAISE EXCEPTION 'usage window % for session % is already settled and cannot be re-settled',
      OLD."window_id", OLD."session_id"
      USING ERRCODE = 'restrict_violation';
  END IF;

  IF OLD."charge_tx_id" IS NOT NULL AND (
       NEW."charge_tx_id" IS DISTINCT FROM OLD."charge_tx_id"
    OR NEW."paid_by" IS DISTINCT FROM OLD."paid_by"
    OR NEW."payment_ref" IS DISTINCT FROM OLD."payment_ref"
    OR NEW."payment_label" IS DISTINCT FROM OLD."payment_label"
  ) THEN
    RAISE EXCEPTION 'usage window % for session % already recorded charge transaction % and cannot be changed',
      OLD."window_id", OLD."session_id", OLD."charge_tx_id"
      USING ERRCODE = 'restrict_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TABLE agents.agent_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    user_id text NOT NULL,
    agent_id text NOT NULL,
    sequence integer NOT NULL,
    kind agents.action_kind NOT NULL,
    status agents.action_status NOT NULL,
    tool text,
    task text,
    provider_id text,
    model text,
    input_tokens bigint DEFAULT 0 NOT NULL,
    output_tokens bigint DEFAULT 0 NOT NULL,
    cost numeric(38,18) DEFAULT 0 NOT NULL,
    refusal_code text,
    user_message_key text NOT NULL,
    user_message_params jsonb DEFAULT '{}'::jsonb NOT NULL,
    input_digest text,
    output_digest text,
    prev_hash text,
    hash text NOT NULL,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_actions_message_key_ck CHECK ((length(user_message_key) > 0)),
    CONSTRAINT agent_actions_refusal_coded_ck CHECK (((status = 'refused'::agents.action_status) = (refusal_code IS NOT NULL))),
    CONSTRAINT agent_actions_refusal_free_ck CHECK (((status <> 'refused'::agents.action_status) OR ((input_tokens = 0) AND (output_tokens = 0) AND (cost = (0)::numeric)))),
    CONSTRAINT agent_actions_sequence_non_negative_ck CHECK ((sequence >= 0)),
    CONSTRAINT agent_actions_usage_non_negative_ck CHECK (((input_tokens >= 0) AND (output_tokens >= 0) AND (cost >= (0)::numeric)))
);

CREATE TABLE agents.agent_alert_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    measure text NOT NULL,
    threshold numeric(38,18) NOT NULL,
    window_minutes integer NOT NULL,
    agent_id text,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_alert_rules_measure_check CHECK ((measure = ANY (ARRAY['refusal_rate'::text, 'failure_rate'::text, 'cost'::text]))),
    CONSTRAINT agent_alert_rules_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80))),
    CONSTRAINT agent_alert_rules_threshold_check CHECK (((threshold >= (0)::numeric) AND ((measure = 'cost'::text) OR (threshold <= (100)::numeric)))),
    CONSTRAINT agent_alert_rules_window_check CHECK (((window_minutes >= 1) AND (window_minutes <= 1440)))
);

CREATE TABLE agents.agent_alert_settings (
    id boolean DEFAULT true NOT NULL,
    notifications text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_alert_settings_notifications_check CHECK ((notifications = ANY (ARRAY['on'::text, 'down'::text]))),
    CONSTRAINT agent_alert_settings_one_row CHECK (id)
);

CREATE TABLE agents.agent_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    window_start timestamp with time zone NOT NULL,
    window_end timestamp with time zone NOT NULL,
    action_rows integer NOT NULL,
    value numeric(38,18) NOT NULL,
    threshold numeric(38,18) NOT NULL,
    delivery text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    handed_off_at timestamp with time zone,
    CONSTRAINT agent_alerts_delivery_check CHECK ((delivery = ANY (ARRAY['pending'::text, 'handed_off'::text]))),
    CONSTRAINT agent_alerts_handed_off_check CHECK (((delivery = 'handed_off'::text) = (handed_off_at IS NOT NULL))),
    CONSTRAINT agent_alerts_rows_check CHECK ((action_rows > 0)),
    CONSTRAINT agent_alerts_window_check CHECK ((window_end > window_start))
);

CREATE TABLE agents.agent_definitions (
    agent_id text NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    guardrail jsonb NOT NULL,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    name text,
    purpose text,
    CONSTRAINT agent_definitions_guardrail_shape_ck CHECK (((jsonb_typeof(guardrail) = 'object'::text) AND (guardrail ? 'limits'::text) AND (guardrail ? 'tools'::text))),
    CONSTRAINT agent_definitions_name_len_ck CHECK (((name IS NULL) OR ((char_length(name) >= 1) AND (char_length(name) <= 120)))),
    CONSTRAINT agent_definitions_purpose_len_ck CHECK (((purpose IS NULL) OR ((char_length(purpose) >= 1) AND (char_length(purpose) <= 400)))),
    CONSTRAINT agent_definitions_version_positive_ck CHECK ((version >= 1))
);

CREATE TABLE agents.agent_fleet_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_key text NOT NULL,
    operator_id text NOT NULL,
    action text NOT NULL,
    agent_ref text,
    kind text,
    reason text,
    filter jsonb DEFAULT '{}'::jsonb NOT NULL,
    row_count integer,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_fleet_audit_action_ck CHECK ((action = ANY (ARRAY['export'::text, 'quarantine'::text, 'restore_request'::text, 'restore'::text, 'kill_kind'::text, 'restore_kind_request'::text, 'restore_kind'::text, 'reassign'::text]))),
    CONSTRAINT agent_fleet_audit_rows_ck CHECK (((row_count IS NULL) OR (row_count >= 0)))
);

CREATE TABLE agents.agent_kind_switches (
    kind text NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    restore_requested_by text,
    restore_requested_at timestamp with time zone,
    CONSTRAINT agent_kind_switches_kind_ck CHECK ((kind = ANY (ARRAY['customer_built'::text, 'product'::text]))),
    CONSTRAINT agent_kind_switches_reason_ck CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT agent_kind_switches_restore_ck CHECK (((restore_requested_by IS NULL) = (restore_requested_at IS NULL)))
);

CREATE TABLE agents.agent_log_reads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_key text NOT NULL,
    operator_id text NOT NULL,
    subject_id text NOT NULL,
    kind text NOT NULL,
    reason text NOT NULL,
    filter jsonb DEFAULT '{}'::jsonb NOT NULL,
    action_id uuid,
    row_count integer NOT NULL,
    read_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_log_reads_action_ck CHECK (((kind = 'transcript'::text) = (action_id IS NOT NULL))),
    CONSTRAINT agent_log_reads_kind_ck CHECK ((kind = ANY (ARRAY['actions'::text, 'export'::text, 'transcript'::text]))),
    CONSTRAINT agent_log_reads_reason_ck CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT agent_log_reads_rows_ck CHECK ((row_count >= 0))
);

CREATE TABLE agents.agent_owner_assignments (
    agent_ref text NOT NULL,
    owner_id text NOT NULL,
    assigned_by text NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_owner_assignments_ref_ck CHECK ((agent_ref ~ '^(product|own):.+$'::text))
);

CREATE TABLE agents.agent_place_intents (
    session_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    tool text NOT NULL,
    action_id uuid,
    result_json text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    request_digest text,
    outcome_state text DEFAULT 'claimed'::text NOT NULL,
    CONSTRAINT agent_place_intents_claim_ck CHECK ((((action_id IS NULL) AND (result_json IS NULL)) OR ((action_id IS NOT NULL) AND (result_json IS NOT NULL)))),
    CONSTRAINT agent_place_intents_digest_len_ck CHECK (((request_digest IS NULL) OR (char_length(request_digest) = 64))),
    CONSTRAINT agent_place_intents_key_len_ck CHECK (((char_length(idempotency_key) >= 1) AND (char_length(idempotency_key) <= 128))),
    CONSTRAINT agent_place_intents_outcome_ck CHECK ((((outcome_state = ANY (ARRAY['claimed'::text, 'unknown'::text])) AND (action_id IS NULL) AND (result_json IS NULL)) OR ((outcome_state = 'executed'::text) AND (action_id IS NOT NULL) AND (result_json IS NOT NULL))))
);

CREATE TABLE agents.agent_policy_overrides (
    data_class text NOT NULL,
    choice text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_policy_overrides_choice_check CHECK ((choice = ANY (ARRAY['hand_off'::text, 'ask_before'::text, 'act_on_request'::text, 'act_without_asking'::text]))),
    CONSTRAINT agent_policy_overrides_class_check CHECK ((data_class = ANY (ARRAY['own_data'::text, 'market_data'::text, 'draft_write'::text, 'live_write'::text])))
);

CREATE TABLE agents.agent_run_events (
    run_id uuid NOT NULL,
    sequence integer NOT NULL,
    state text NOT NULL,
    code text,
    occurred_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_run_events_sequence_check CHECK ((sequence >= 1)),
    CONSTRAINT agent_run_events_state_check CHECK ((state = ANY (ARRAY['admitted'::text, 'running'::text, 'waiting_approval'::text, 'completed'::text, 'refused'::text, 'failed'::text])))
);

CREATE TABLE agents.agent_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_key text NOT NULL,
    user_id text NOT NULL,
    session_id uuid NOT NULL,
    request_id text NOT NULL,
    agent_id text NOT NULL,
    task text,
    state text NOT NULL,
    reply text,
    cost numeric(38,18),
    asset_id text,
    metered boolean,
    action_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    provenance jsonb,
    request_digest text,
    CONSTRAINT agent_runs_completed_ck CHECK (((state = 'completed'::text) = (reply IS NOT NULL))),
    CONSTRAINT agent_runs_digest_len_ck CHECK (((request_digest IS NULL) OR (char_length(request_digest) = 64))),
    CONSTRAINT agent_runs_provenance_completed_ck CHECK (((provenance IS NULL) OR (state = 'completed'::text))),
    CONSTRAINT agent_runs_state_check CHECK ((state = ANY (ARRAY['admitted'::text, 'running'::text, 'waiting_approval'::text, 'completed'::text, 'refused'::text, 'failed'::text])))
);

CREATE TABLE agents.agent_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    agent_id text NOT NULL,
    guardrail jsonb NOT NULL,
    guardrail_version integer NOT NULL,
    status agents.session_status DEFAULT 'open'::agents.session_status NOT NULL,
    metered boolean DEFAULT true NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT agent_sessions_close_after_open_ck CHECK (((closed_at IS NULL) OR (closed_at >= opened_at))),
    CONSTRAINT agent_sessions_close_consistent_ck CHECK (((status = 'closed'::agents.session_status) = (closed_at IS NOT NULL))),
    CONSTRAINT agent_sessions_guardrail_shape_ck CHECK (((jsonb_typeof(guardrail) = 'object'::text) AND (guardrail ? 'limits'::text)))
);

CREATE TABLE agents.agent_switches (
    agent_ref text NOT NULL,
    reason text NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    restore_requested_by text,
    restore_requested_at timestamp with time zone,
    CONSTRAINT agent_switches_reason_ck CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT agent_switches_ref_ck CHECK ((agent_ref ~ '^(product|own):.+$'::text)),
    CONSTRAINT agent_switches_restore_ck CHECK (((restore_requested_by IS NULL) = (restore_requested_at IS NULL)))
);

CREATE TABLE agents.agent_transcripts (
    action_id uuid NOT NULL,
    user_id text NOT NULL,
    text text NOT NULL,
    stored_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    CONSTRAINT agent_transcripts_expiry_ck CHECK ((expires_at > stored_at))
);

CREATE TABLE agents.coach_runs (
    user_id text NOT NULL,
    request_id text NOT NULL,
    session_id uuid NOT NULL,
    run_key text NOT NULL,
    question_digest text NOT NULL,
    status text NOT NULL,
    answer text,
    citations jsonb DEFAULT '[]'::jsonb NOT NULL,
    next_lesson jsonb,
    engine text,
    billed_amount numeric(38,18),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    answered_at timestamp with time zone,
    journal jsonb,
    CONSTRAINT coach_runs_answered_ck CHECK (((status = 'answered'::text) = (answer IS NOT NULL))),
    CONSTRAINT coach_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'answered'::text, 'lost'::text])))
);

CREATE TABLE agents.event_outbox (
    seq bigint NOT NULL,
    subject text NOT NULL,
    idempotency_key text NOT NULL,
    envelope text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error text,
    published_at timestamp with time zone,
    CONSTRAINT event_outbox_envelope_ck CHECK (((length(subject) > 0) AND (length(idempotency_key) > 0) AND (jsonb_typeof((envelope)::jsonb) = 'object'::text) AND (NOT (((envelope)::jsonb ->> 'subject'::text) IS DISTINCT FROM subject)) AND (NOT (((envelope)::jsonb ->> 'idempotencyKey'::text) IS DISTINCT FROM idempotency_key))))
);

CREATE SEQUENCE agents.event_outbox_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE agents.event_outbox_seq_seq OWNED BY agents.event_outbox.seq;

CREATE TABLE agents.navigator_approval_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    session_id uuid NOT NULL,
    request_key text NOT NULL,
    tool text NOT NULL,
    ask_text text NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT navigator_approval_requests_status_ck CHECK ((status = 'waiting'::text)),
    CONSTRAINT navigator_approval_requests_tool_ck CHECK ((tool = 'trade'::text))
);

CREATE TABLE agents.navigator_onchain_bindings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    chain_id integer NOT NULL,
    account text NOT NULL,
    session_key text NOT NULL,
    spend_limit_wei numeric(78,0) NOT NULL,
    valid_until bigint NOT NULL,
    targets text[] NOT NULL,
    selectors text[] NOT NULL,
    spec_hash text NOT NULL,
    bind_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    revoke_requested_at timestamp with time zone,
    CONSTRAINT navigator_onchain_bindings_cap_ck CHECK ((spend_limit_wei >= (0)::numeric)),
    CONSTRAINT navigator_onchain_bindings_scope_ck CHECK (((cardinality(targets) > 0) AND (cardinality(selectors) > 0)))
);

CREATE TABLE agents.navigator_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    session_id uuid NOT NULL,
    order_key text NOT NULL,
    ask_text text NOT NULL,
    chain_id integer NOT NULL,
    account text NOT NULL,
    session_key text NOT NULL,
    spec_hash text NOT NULL,
    pool text NOT NULL,
    token_in text NOT NULL,
    token_in_symbol text NOT NULL,
    token_out text NOT NULL,
    token_out_symbol text NOT NULL,
    amount_in_wei numeric(78,0) NOT NULL,
    min_out_wei numeric(78,0) NOT NULL,
    status text DEFAULT 'sending'::text NOT NULL,
    tx_hash text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT navigator_orders_amount_ck CHECK (((amount_in_wei > (0)::numeric) AND (min_out_wei > (0)::numeric))),
    CONSTRAINT navigator_orders_status_ck CHECK ((status = ANY (ARRAY['sending'::text, 'sent'::text, 'filled'::text, 'reverted'::text, 'failed'::text])))
);

CREATE TABLE agents.own_agent_account_access (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    grant_key text NOT NULL,
    venue_id text NOT NULL,
    venue_owner text NOT NULL,
    sub_account text NOT NULL,
    name text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    CONSTRAINT own_agent_account_access_ends_ck CHECK ((ends_at > granted_at)),
    CONSTRAINT own_agent_account_access_owner_ck CHECK ((venue_owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT own_agent_account_access_sub_ck CHECK ((sub_account ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE agents.own_agent_approval_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    session_id uuid NOT NULL,
    tool text NOT NULL,
    input_json jsonb NOT NULL,
    rule_id uuid,
    status text DEFAULT 'waiting'::text NOT NULL,
    request_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    replaced_by uuid,
    result_json jsonb,
    ran_at timestamp with time zone,
    running_since timestamp with time zone,
    failure_code text,
    published_at timestamp with time zone,
    decided_by text,
    CONSTRAINT own_agent_approval_requests_decided_by_ck CHECK (((decided_by IS NULL) OR (decided_by = ANY (ARRAY['person'::text, 'reviewer'::text])))),
    CONSTRAINT own_agent_approval_requests_decided_ck CHECK ((((status = 'waiting'::text) = (decided_at IS NULL)) AND ((status = 'replaced'::text) = (replaced_by IS NOT NULL)) AND ((result_json IS NULL) OR (status = 'approved'::text)) AND ((ran_at IS NULL) = (result_json IS NULL)) AND ((status = 'failed'::text) = (failure_code IS NOT NULL)))),
    CONSTRAINT own_agent_approval_requests_status_ck CHECK ((status = ANY (ARRAY['waiting'::text, 'approved'::text, 'rejected'::text, 'expired'::text, 'replaced'::text, 'failed'::text])))
);

CREATE TABLE agents.own_agent_auto_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_key text NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    source text NOT NULL,
    source_id uuid NOT NULL,
    ordinal integer,
    event_id text,
    due_at timestamp with time zone NOT NULL,
    state text DEFAULT 'claimed'::text NOT NULL,
    code text,
    reason_code text,
    session_id uuid,
    cost numeric(38,18),
    wakes integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_auto_runs_cost_ck CHECK (((cost IS NULL) OR (cost >= (0)::numeric))),
    CONSTRAINT own_agent_auto_runs_source_ck CHECK ((((source = 'schedule'::text) AND (ordinal >= 1) AND (event_id IS NULL)) OR ((source = 'trigger'::text) AND (ordinal IS NULL) AND (event_id IS NOT NULL)))),
    CONSTRAINT own_agent_auto_runs_state_ck CHECK ((state = ANY (ARRAY['claimed'::text, 'ran'::text, 'skipped'::text, 'refused'::text, 'failed'::text]))),
    CONSTRAINT own_agent_auto_runs_wakes_ck CHECK ((wakes >= 1))
);

CREATE TABLE agents.own_agent_background_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id text NOT NULL,
    agent_id uuid NOT NULL,
    request_key text NOT NULL,
    ask text NOT NULL,
    steps_total integer NOT NULL,
    steps_done integer DEFAULT 0 NOT NULL,
    state text DEFAULT 'running'::text NOT NULL,
    stop_code text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_background_runs_ask_ck CHECK ((char_length(ask) <= 4000)),
    CONSTRAINT own_agent_background_runs_state_ck CHECK ((state = ANY (ARRAY['running'::text, 'done'::text, 'stopped'::text]))),
    CONSTRAINT own_agent_background_runs_steps_ck CHECK (((steps_total >= 1) AND ((steps_done >= 0) AND (steps_done <= steps_total)))),
    CONSTRAINT own_agent_background_runs_stop_ck CHECK (((state = 'stopped'::text) = (stop_code IS NOT NULL)))
);

CREATE TABLE agents.own_agent_co_owners (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    co_owner_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_co_owners_not_owner_ck CHECK ((co_owner_id <> owner_id))
);

CREATE TABLE agents.own_agent_consents (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    data_class text NOT NULL,
    consent_key text NOT NULL,
    granted_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_consents_class_ck CHECK ((data_class = ANY (ARRAY['own_data'::text, 'market_data'::text, 'draft_write'::text, 'live_write'::text])))
);

CREATE TABLE agents.own_agent_data_controls (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    memory_enabled boolean DEFAULT true NOT NULL,
    keep_transcripts boolean DEFAULT false NOT NULL,
    share_transcripts boolean DEFAULT false NOT NULL,
    share_memory boolean DEFAULT false NOT NULL,
    shared_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.own_agent_eval_cases (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    "position" integer NOT NULL,
    input text NOT NULL,
    expected text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_eval_cases_position_ck CHECK (("position" >= 0))
);

CREATE TABLE agents.own_agent_eval_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    request_id text NOT NULL,
    request_key text NOT NULL,
    cases_json jsonb NOT NULL,
    repeats integer NOT NULL,
    threshold text NOT NULL,
    passed integer NOT NULL,
    total integer NOT NULL,
    score text NOT NULL,
    verdict text NOT NULL,
    results_json jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_eval_runs_counts_ck CHECK (((repeats >= 1) AND (total >= 1) AND (passed >= 0) AND (passed <= total))),
    CONSTRAINT own_agent_eval_runs_verdict_ck CHECK ((verdict = ANY (ARRAY['pass'::text, 'fail'::text])))
);

CREATE TABLE agents.own_agent_limits (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    per_call numeric(38,18) NOT NULL,
    per_session numeric(38,18) NOT NULL,
    per_period numeric(38,18) NOT NULL,
    period text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_limits_amounts_ck CHECK (((per_call >= (0)::numeric) AND (per_session >= (0)::numeric) AND (per_period >= (0)::numeric))),
    CONSTRAINT own_agent_limits_period_ck CHECK ((period = 'month'::text))
);

CREATE TABLE agents.own_agent_memory (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    item_key text NOT NULL,
    text text NOT NULL,
    source_run_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_memory_text_ck CHECK (((length(text) >= 1) AND (length(text) <= 500)))
);

CREATE TABLE agents.own_agent_payment_methods (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    kind text NOT NULL,
    address text NOT NULL,
    chosen_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_payment_methods_address_ck CHECK ((address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT own_agent_payment_methods_kind_ck CHECK ((kind = 'wallet'::text))
);

CREATE TABLE agents.own_agent_policy_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    effect text NOT NULL,
    action text NOT NULL,
    scope text NOT NULL,
    rule_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    CONSTRAINT own_agent_policy_rules_action_ck CHECK ((action = ANY (ARRAY['place_order'::text, 'cancel_order'::text, 'amend_order'::text]))),
    CONSTRAINT own_agent_policy_rules_effect_ck CHECK ((effect = ANY (ARRAY['allow'::text, 'deny'::text]))),
    CONSTRAINT own_agent_policy_rules_scope_ck CHECK ((scope = ANY (ARRAY['all'::text, 'main'::text])))
);

CREATE TABLE agents.own_agent_policy_settings (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    rules_required boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.own_agent_reviewer_settings (
    owner_id text NOT NULL,
    agent_id uuid NOT NULL,
    enabled boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.own_agent_reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id text NOT NULL,
    agent_id uuid NOT NULL,
    session_id uuid NOT NULL,
    request_id text NOT NULL,
    idempotency_key text NOT NULL,
    tool text NOT NULL,
    decision text NOT NULL,
    reason_code text NOT NULL,
    input_digest text NOT NULL,
    engine text,
    approval_request_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_reviews_decision_ck CHECK ((decision = ANY (ARRAY['proceed'::text, 'needs_person'::text, 'refuse'::text]))),
    CONSTRAINT own_agent_reviews_engine_ck CHECK (((engine IS NULL) OR (engine = ANY (ARRAY['test'::text, 'live'::text])))),
    CONSTRAINT own_agent_reviews_request_ck CHECK (((decision <> 'refuse'::text) OR (approval_request_id IS NULL)))
);

CREATE TABLE agents.own_agent_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    tool text NOT NULL,
    choice text NOT NULL,
    rule_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_rules_choice_ck CHECK ((choice = ANY (ARRAY['hand_off'::text, 'ask_before'::text, 'act_on_request'::text, 'act_without_asking'::text])))
);

CREATE TABLE agents.own_agent_schedules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    create_key text NOT NULL,
    repeat text NOT NULL,
    interval_minutes integer,
    per_run_cap numeric(38,18),
    ask text NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    next_ordinal integer DEFAULT 1 NOT NULL,
    next_due_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_schedules_cap_ck CHECK (((per_run_cap IS NULL) OR (per_run_cap >= (0)::numeric))),
    CONSTRAINT own_agent_schedules_due_ck CHECK (((state = 'active'::text) = (next_due_at IS NOT NULL))),
    CONSTRAINT own_agent_schedules_interval_ck CHECK ((((repeat = 'once'::text) AND (interval_minutes IS NULL)) OR ((repeat = 'repeat'::text) AND (interval_minutes >= 1)))),
    CONSTRAINT own_agent_schedules_repeat_ck CHECK ((repeat = ANY (ARRAY['once'::text, 'repeat'::text]))),
    CONSTRAINT own_agent_schedules_state_ck CHECK ((state = ANY (ARRAY['active'::text, 'completed'::text, 'cancelled'::text])))
);

CREATE TABLE agents.own_agent_session_versions (
    session_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    version integer NOT NULL,
    instructions text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_session_versions_version_ck CHECK ((version >= 1))
);

CREATE TABLE agents.own_agent_surfaces (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    surface text NOT NULL,
    version integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_surfaces_surface_ck CHECK ((surface = ANY (ARRAY['my_agents'::text, 'chat'::text])))
);

CREATE TABLE agents.own_agent_test_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    request_id text NOT NULL,
    request_key text NOT NULL,
    kind text NOT NULL,
    tool text,
    input_json jsonb,
    checks_json jsonb,
    effect_json jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ask text,
    reply text,
    live_engine text,
    log_json jsonb,
    content text,
    output_schema text,
    guard_json jsonb,
    draft_json jsonb,
    memory_json jsonb,
    CONSTRAINT own_agent_test_runs_kind_ck CHECK ((((kind = ANY (ARRAY['dry_run'::text, 'tool_test'::text])) AND (tool IS NOT NULL) AND (input_json IS NOT NULL) AND (checks_json IS NOT NULL) AND (effect_json IS NOT NULL)) OR ((kind = 'engine_run'::text) AND (ask IS NOT NULL) AND (reply IS NOT NULL) AND (log_json IS NOT NULL) AND (live_engine = ANY (ARRAY['sandbox'::text, 'live'::text, 'unknown'::text])))))
);

CREATE TABLE agents.own_agent_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    token_hash text NOT NULL,
    scopes jsonb NOT NULL,
    issued_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_tokens_expiry_ck CHECK ((expires_at > issued_at)),
    CONSTRAINT own_agent_tokens_scopes_ck CHECK ((jsonb_typeof(scopes) = 'array'::text))
);

CREATE TABLE agents.own_agent_trigger_deliveries (
    trigger_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    envelope_id text NOT NULL,
    event_id text NOT NULL,
    redelivered boolean NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.own_agent_triggers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    create_key text NOT NULL,
    subject text NOT NULL,
    per_run_cap numeric(38,18),
    ask text NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_triggers_cap_ck CHECK (((per_run_cap IS NULL) OR (per_run_cap >= (0)::numeric))),
    CONSTRAINT own_agent_triggers_state_ck CHECK ((state = ANY (ARRAY['active'::text, 'cancelled'::text])))
);

CREATE TABLE agents.own_agent_usage_alerts (
    alert_key text NOT NULL,
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    month text NOT NULL,
    alert_at numeric(38,18) NOT NULL,
    spent numeric(38,18) NOT NULL,
    asset_id text NOT NULL,
    email boolean NOT NULL,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_usage_alerts_month_ck CHECK ((month ~ '^[0-9]{4}-[0-9]{2}$'::text))
);

CREATE TABLE agents.own_agent_usage_limits (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    alert_at numeric(38,18),
    hard_limit numeric(38,18),
    email boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_usage_limits_amounts_ck CHECK ((((alert_at IS NULL) OR (alert_at > (0)::numeric)) AND ((hard_limit IS NULL) OR (hard_limit > (0)::numeric)))),
    CONSTRAINT own_agent_usage_limits_order_ck CHECK (((alert_at IS NULL) OR (hard_limit IS NULL) OR (alert_at < hard_limit)))
);

CREATE TABLE agents.own_agent_versions (
    agent_id uuid NOT NULL,
    owner_id text NOT NULL,
    version integer NOT NULL,
    name text NOT NULL,
    instructions text NOT NULL,
    tools jsonb NOT NULL,
    per_session_cap numeric(38,18),
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_agent_versions_tools_ck CHECK ((jsonb_typeof(tools) = 'array'::text)),
    CONSTRAINT own_agent_versions_version_ck CHECK ((version >= 1))
);

CREATE TABLE agents.own_agents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_id text NOT NULL,
    template text NOT NULL,
    name text DEFAULT ''::text NOT NULL,
    instructions text DEFAULT ''::text NOT NULL,
    tools jsonb DEFAULT '[]'::jsonb NOT NULL,
    per_session_cap numeric(38,18),
    version integer DEFAULT 1 NOT NULL,
    state text DEFAULT 'draft'::text NOT NULL,
    create_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    paused_at timestamp with time zone,
    CONSTRAINT own_agents_cap_ck CHECK (((per_session_cap IS NULL) OR (per_session_cap > (0)::numeric))),
    CONSTRAINT own_agents_instructions_ck CHECK ((char_length(instructions) <= 4000)),
    CONSTRAINT own_agents_name_ck CHECK ((char_length(name) <= 64)),
    CONSTRAINT own_agents_state_ck CHECK ((state = ANY (ARRAY['draft'::text, 'published'::text]))),
    CONSTRAINT own_agents_tools_ck CHECK ((jsonb_typeof(tools) = 'array'::text)),
    CONSTRAINT own_agents_version_ck CHECK ((version >= 1))
);

CREATE TABLE agents.route_change_audit (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    business_key text NOT NULL,
    change_id uuid NOT NULL,
    task text NOT NULL,
    action text NOT NULL,
    operator_id text NOT NULL,
    proposed_by text NOT NULL,
    before jsonb NOT NULL,
    after jsonb NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT route_change_audit_action_check CHECK ((action = ANY (ARRAY['propose'::text, 'withdraw'::text, 'confirm'::text])))
);

CREATE TABLE agents.route_change_requests (
    id uuid NOT NULL,
    request_id text NOT NULL,
    task text NOT NULL,
    max_output_tokens integer NOT NULL,
    input_per_million numeric(38,18),
    output_per_million numeric(38,18),
    status text DEFAULT 'pending'::text NOT NULL,
    proposed_by text NOT NULL,
    confirmed_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT route_change_requests_applied_check CHECK (((status = 'applied'::text) = (confirmed_by IS NOT NULL))),
    CONSTRAINT route_change_requests_ceiling_check CHECK (((max_output_tokens >= 1) AND (max_output_tokens <= 1000000))),
    CONSTRAINT route_change_requests_decided_check CHECK (((status = 'pending'::text) = (decided_at IS NULL))),
    CONSTRAINT route_change_requests_rates_check CHECK ((((input_per_million IS NULL) = (output_per_million IS NULL)) AND (COALESCE(input_per_million, (0)::numeric) >= (0)::numeric) AND (COALESCE(output_per_million, (0)::numeric) >= (0)::numeric))),
    CONSTRAINT route_change_requests_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'applied'::text, 'withdrawn'::text]))),
    CONSTRAINT route_change_requests_two_founders_check CHECK (((confirmed_by IS NULL) OR (confirmed_by <> proposed_by)))
);

CREATE TABLE agents.route_overrides (
    task text NOT NULL,
    max_output_tokens integer NOT NULL,
    input_per_million numeric(38,18),
    output_per_million numeric(38,18),
    prior_input_per_million numeric(38,18),
    prior_output_per_million numeric(38,18),
    price_from timestamp with time zone NOT NULL,
    change_id uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT route_overrides_ceiling_check CHECK (((max_output_tokens >= 1) AND (max_output_tokens <= 1000000))),
    CONSTRAINT route_overrides_prior_rates_check CHECK (((prior_input_per_million IS NULL) = (prior_output_per_million IS NULL))),
    CONSTRAINT route_overrides_rates_check CHECK (((input_per_million IS NULL) = (output_per_million IS NULL)))
);

CREATE TABLE agents.run_webhook_deliveries (
    event_id text NOT NULL,
    endpoint_id uuid NOT NULL,
    user_id text NOT NULL,
    run_id uuid NOT NULL,
    payload jsonb NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_status integer,
    last_error text,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_until timestamp with time zone,
    delivered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT run_webhook_deliveries_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'delivered'::text, 'failed'::text])))
);

CREATE TABLE agents.run_webhook_endpoints (
    id uuid NOT NULL,
    user_id text NOT NULL,
    url text NOT NULL,
    secret text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    disabled_at timestamp with time zone
);

CREATE TABLE agents.selected_sessions (
    user_id text NOT NULL,
    session_id uuid NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.self_freezes_applied (
    freeze_id uuid NOT NULL,
    user_id text NOT NULL,
    since timestamp with time zone NOT NULL,
    applied jsonb NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.session_background_run_steps (
    run_id uuid NOT NULL,
    n integer NOT NULL,
    state text DEFAULT 'in_flight'::text NOT NULL,
    reply text,
    cost text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT session_background_run_steps_finished_ck CHECK (((state = 'in_flight'::text) = (finished_at IS NULL))),
    CONSTRAINT session_background_run_steps_n_ck CHECK ((n >= 1)),
    CONSTRAINT session_background_run_steps_state_ck CHECK ((state = ANY (ARRAY['in_flight'::text, 'done'::text, 'done_after_stop'::text, 'refused'::text])))
);

CREATE TABLE agents.session_background_run_stop_windows (
    run_id uuid NOT NULL,
    window_id text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.session_background_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    session_id uuid NOT NULL,
    agent_id text NOT NULL,
    request_key text NOT NULL,
    task text NOT NULL,
    ask text NOT NULL,
    follow_ups jsonb DEFAULT '[]'::jsonb NOT NULL,
    notice text NOT NULL,
    steps_total integer NOT NULL,
    state text DEFAULT 'queued'::text NOT NULL,
    failure_code text,
    resumed_at timestamp with time zone,
    stop_result jsonb,
    finished_at timestamp with time zone,
    notice_published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT session_background_runs_ask_ck CHECK ((length(btrim(ask)) > 0)),
    CONSTRAINT session_background_runs_notice_ck CHECK ((notice = ANY (ARRAY['inapp'::text, 'email'::text, 'sms'::text, 'push'::text]))),
    CONSTRAINT session_background_runs_state_ck CHECK ((state = ANY (ARRAY['queued'::text, 'running'::text, 'paused'::text, 'completed'::text, 'stopped'::text, 'failed'::text]))),
    CONSTRAINT session_background_runs_steps_ck CHECK ((steps_total >= 1))
);

CREATE TABLE agents.spend_limit_requests (
    user_id text NOT NULL,
    idempotency_key text NOT NULL,
    digest text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.spend_reservations (
    user_id text NOT NULL,
    reservation_key text NOT NULL,
    session_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    committed_amount numeric(38,18),
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT spend_reservations_amount_ck CHECK ((amount >= (0)::numeric)),
    CONSTRAINT spend_reservations_committed_ck CHECK ((((status = 'committed'::text) AND (committed_amount IS NOT NULL) AND (committed_amount >= (0)::numeric) AND (committed_amount <= amount)) OR ((status <> 'committed'::text) AND (committed_amount IS NULL)))),
    CONSTRAINT spend_reservations_status_ck CHECK ((status = ANY (ARRAY['held'::text, 'committed'::text, 'released'::text])))
);

CREATE TABLE agents.team_held_actions (
    id uuid NOT NULL,
    business_id uuid NOT NULL,
    own_agent_id text NOT NULL,
    creator_user_id text NOT NULL,
    tool text NOT NULL,
    seq integer NOT NULL,
    idempotency_key text NOT NULL,
    status text DEFAULT 'held'::text NOT NULL,
    approved_by text,
    approved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_held_actions_approved_ck CHECK (((status = 'approved'::text) = (approved_by IS NOT NULL))),
    CONSTRAINT team_held_actions_four_eyes_ck CHECK (((approved_by IS NULL) OR (approved_by <> creator_user_id))),
    CONSTRAINT team_held_actions_status_ck CHECK ((status = ANY (ARRAY['held'::text, 'approved'::text])))
);

CREATE TABLE agents.team_pool_allocations (
    business_id uuid NOT NULL,
    member_user_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    CONSTRAINT team_pool_allocations_nonnegative_ck CHECK ((amount >= (0)::numeric))
);

CREATE TABLE agents.team_pools (
    business_id uuid NOT NULL,
    asset_id text NOT NULL,
    pool_limit numeric(38,18) NOT NULL,
    version integer NOT NULL,
    idempotency_key text NOT NULL,
    digest text NOT NULL,
    set_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_pools_limit_ck CHECK ((pool_limit > (0)::numeric)),
    CONSTRAINT team_pools_version_ck CHECK ((version > 0))
);

CREATE TABLE agents.team_project_members (
    project_id uuid NOT NULL,
    member_user_id text NOT NULL
);

CREATE TABLE agents.team_projects (
    id uuid NOT NULL,
    business_id uuid NOT NULL,
    name text NOT NULL,
    asset_id text NOT NULL,
    project_limit numeric(38,18) NOT NULL,
    seq integer NOT NULL,
    idempotency_key text NOT NULL,
    digest text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_projects_limit_ck CHECK ((project_limit > (0)::numeric)),
    CONSTRAINT team_projects_name_ck CHECK ((length(btrim(name)) > 0))
);

CREATE TABLE agents.team_role_grants (
    business_id uuid NOT NULL,
    member_user_id text NOT NULL,
    role text NOT NULL,
    allow boolean NOT NULL,
    deny boolean NOT NULL,
    version integer NOT NULL,
    idempotency_key text NOT NULL,
    digest text NOT NULL,
    granted_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT team_role_grants_role_ck CHECK ((role = ANY (ARRAY['creator'::text, 'runner'::text, 'approver'::text, 'log_reader'::text, 'spend_reader'::text]))),
    CONSTRAINT team_role_grants_version_ck CHECK ((version > 0))
);

CREATE TABLE agents.team_sessions (
    session_id uuid NOT NULL,
    business_id uuid NOT NULL,
    member_user_id text NOT NULL,
    own_agent_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE agents.think_claims (
    session_id uuid NOT NULL,
    request_id text NOT NULL,
    claimed_at timestamp with time zone DEFAULT now() NOT NULL,
    request_digest text,
    outcome_state text DEFAULT 'claimed'::text NOT NULL,
    CONSTRAINT think_claims_digest_len_ck CHECK (((request_digest IS NULL) OR (char_length(request_digest) = 64))),
    CONSTRAINT think_claims_outcome_ck CHECK ((outcome_state = ANY (ARRAY['claimed'::text, 'unknown'::text, 'completed'::text])))
);

CREATE TABLE agents.usage_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id uuid NOT NULL,
    window_id text NOT NULL,
    request_id text NOT NULL,
    task text NOT NULL,
    provider_id text NOT NULL,
    model text NOT NULL,
    input_tokens bigint NOT NULL,
    output_tokens bigint NOT NULL,
    input_price_per_million numeric(38,18) NOT NULL,
    output_price_per_million numeric(38,18) NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT usage_records_non_negative_ck CHECK (((input_tokens >= 0) AND (output_tokens >= 0) AND (input_price_per_million >= (0)::numeric) AND (output_price_per_million >= (0)::numeric)))
);

CREATE TABLE agents.usage_windows (
    session_id uuid NOT NULL,
    window_id text NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    sealed_at timestamp with time zone,
    charged_amount numeric(38,18),
    charge_key text,
    charge_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    charged_asset text,
    paid_by text,
    payment_ref text,
    payment_label text,
    owed_by_business text,
    CONSTRAINT usage_windows_amount_non_negative_ck CHECK (((charged_amount IS NULL) OR (charged_amount >= (0)::numeric))),
    CONSTRAINT usage_windows_charged_asset_len_ck CHECK (((charged_asset IS NULL) OR ((char_length(charged_asset) >= 1) AND (char_length(charged_asset) <= 32)))),
    CONSTRAINT usage_windows_paid_by_ck CHECK (((paid_by IS NULL) OR ((paid_by = 'ledger'::text) AND (payment_ref IS NULL)) OR ((paid_by = 'partner'::text) AND (payment_ref IS NOT NULL)))),
    CONSTRAINT usage_windows_seal_complete_ck CHECK (((sealed_at IS NULL) OR ((charged_amount IS NOT NULL) AND (charge_key IS NOT NULL)))),
    CONSTRAINT usage_windows_unsealed_uncharged_ck CHECK (((sealed_at IS NOT NULL) OR ((charged_amount IS NULL) AND (charge_key IS NULL) AND (charge_tx_id IS NULL))))
);

CREATE TABLE agents.user_spend_limits (
    user_id text NOT NULL,
    asset_id text NOT NULL,
    per_call numeric(38,18) NOT NULL,
    per_session numeric(38,18) NOT NULL,
    per_period numeric(38,18) NOT NULL,
    period text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT user_spend_limits_nonnegative_ck CHECK (((per_call >= (0)::numeric) AND (per_session >= (0)::numeric) AND (per_period >= (0)::numeric))),
    CONSTRAINT user_spend_limits_period_ck CHECK ((period = ANY (ARRAY['day'::text, 'week'::text, 'month'::text])))
);

ALTER TABLE ONLY agents.event_outbox ALTER COLUMN seq SET DEFAULT nextval('agents.event_outbox_seq_seq'::regclass);

ALTER TABLE ONLY agents.agent_actions
    ADD CONSTRAINT agent_actions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.agent_alert_rules
    ADD CONSTRAINT agent_alert_rules_name_key UNIQUE (name);

ALTER TABLE ONLY agents.agent_alert_rules
    ADD CONSTRAINT agent_alert_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.agent_alert_settings
    ADD CONSTRAINT agent_alert_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.agent_alerts
    ADD CONSTRAINT agent_alerts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.agent_alerts
    ADD CONSTRAINT agent_alerts_rule_window_key UNIQUE (rule_id, window_start);

ALTER TABLE ONLY agents.agent_definitions
    ADD CONSTRAINT agent_definitions_pkey PRIMARY KEY (agent_id);

ALTER TABLE ONLY agents.agent_fleet_audit
    ADD CONSTRAINT agent_fleet_audit_business_key_key UNIQUE (business_key);

ALTER TABLE ONLY agents.agent_fleet_audit
    ADD CONSTRAINT agent_fleet_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.agent_kind_switches
    ADD CONSTRAINT agent_kind_switches_pkey PRIMARY KEY (kind);

ALTER TABLE ONLY agents.agent_log_reads
    ADD CONSTRAINT agent_log_reads_business_key_key UNIQUE (business_key);

ALTER TABLE ONLY agents.agent_log_reads
    ADD CONSTRAINT agent_log_reads_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.agent_owner_assignments
    ADD CONSTRAINT agent_owner_assignments_pkey PRIMARY KEY (agent_ref);

ALTER TABLE ONLY agents.agent_place_intents
    ADD CONSTRAINT agent_place_intents_pkey PRIMARY KEY (session_id, idempotency_key);

ALTER TABLE ONLY agents.agent_policy_overrides
    ADD CONSTRAINT agent_policy_overrides_pkey PRIMARY KEY (data_class);

ALTER TABLE ONLY agents.agent_run_events
    ADD CONSTRAINT agent_run_events_pkey PRIMARY KEY (run_id, sequence);

ALTER TABLE ONLY agents.agent_runs
    ADD CONSTRAINT agent_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.agent_runs
    ADD CONSTRAINT agent_runs_run_key_key UNIQUE (run_key);

ALTER TABLE ONLY agents.agent_runs
    ADD CONSTRAINT agent_runs_session_id_request_id_key UNIQUE (session_id, request_id);

ALTER TABLE ONLY agents.agent_sessions
    ADD CONSTRAINT agent_sessions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.agent_switches
    ADD CONSTRAINT agent_switches_pkey PRIMARY KEY (agent_ref);

ALTER TABLE ONLY agents.agent_transcripts
    ADD CONSTRAINT agent_transcripts_pkey PRIMARY KEY (action_id);

ALTER TABLE ONLY agents.coach_runs
    ADD CONSTRAINT coach_runs_pkey PRIMARY KEY (user_id, request_id);

ALTER TABLE ONLY agents.coach_runs
    ADD CONSTRAINT coach_runs_run_key_key UNIQUE (run_key);

ALTER TABLE ONLY agents.event_outbox
    ADD CONSTRAINT event_outbox_key_uq UNIQUE (idempotency_key);

ALTER TABLE ONLY agents.event_outbox
    ADD CONSTRAINT event_outbox_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY agents.navigator_approval_requests
    ADD CONSTRAINT navigator_approval_requests_key_uq UNIQUE (user_id, request_key);

ALTER TABLE ONLY agents.navigator_approval_requests
    ADD CONSTRAINT navigator_approval_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.navigator_onchain_bindings
    ADD CONSTRAINT navigator_onchain_bindings_key_uq UNIQUE (user_id, bind_key);

ALTER TABLE ONLY agents.navigator_onchain_bindings
    ADD CONSTRAINT navigator_onchain_bindings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.navigator_orders
    ADD CONSTRAINT navigator_orders_key_uq UNIQUE (user_id, order_key);

ALTER TABLE ONLY agents.navigator_orders
    ADD CONSTRAINT navigator_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_account_access
    ADD CONSTRAINT own_agent_account_access_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_approval_requests
    ADD CONSTRAINT own_agent_approval_requests_key_uq UNIQUE (owner_id, request_key);

ALTER TABLE ONLY agents.own_agent_approval_requests
    ADD CONSTRAINT own_agent_approval_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_auto_runs
    ADD CONSTRAINT own_agent_auto_runs_key_uq UNIQUE (run_key);

ALTER TABLE ONLY agents.own_agent_auto_runs
    ADD CONSTRAINT own_agent_auto_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_background_runs
    ADD CONSTRAINT own_agent_background_runs_key_uq UNIQUE (owner_id, request_key);

ALTER TABLE ONLY agents.own_agent_background_runs
    ADD CONSTRAINT own_agent_background_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_co_owners
    ADD CONSTRAINT own_agent_co_owners_pk PRIMARY KEY (agent_id, co_owner_id);

ALTER TABLE ONLY agents.own_agent_consents
    ADD CONSTRAINT own_agent_consents_key_uq UNIQUE (consent_key);

ALTER TABLE ONLY agents.own_agent_consents
    ADD CONSTRAINT own_agent_consents_pkey PRIMARY KEY (owner_id, agent_id, data_class);

ALTER TABLE ONLY agents.own_agent_data_controls
    ADD CONSTRAINT own_agent_data_controls_pkey PRIMARY KEY (agent_id);

ALTER TABLE ONLY agents.own_agent_eval_cases
    ADD CONSTRAINT own_agent_eval_cases_pkey PRIMARY KEY (owner_id, agent_id, "position");

ALTER TABLE ONLY agents.own_agent_eval_runs
    ADD CONSTRAINT own_agent_eval_runs_key_uq UNIQUE (owner_id, request_key);

ALTER TABLE ONLY agents.own_agent_eval_runs
    ADD CONSTRAINT own_agent_eval_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_limits
    ADD CONSTRAINT own_agent_limits_pkey PRIMARY KEY (agent_id);

ALTER TABLE ONLY agents.own_agent_memory
    ADD CONSTRAINT own_agent_memory_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_payment_methods
    ADD CONSTRAINT own_agent_payment_methods_pkey PRIMARY KEY (agent_id);

ALTER TABLE ONLY agents.own_agent_policy_rules
    ADD CONSTRAINT own_agent_policy_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_policy_settings
    ADD CONSTRAINT own_agent_policy_settings_pkey PRIMARY KEY (agent_id);

ALTER TABLE ONLY agents.own_agent_reviewer_settings
    ADD CONSTRAINT own_agent_reviewer_settings_pkey PRIMARY KEY (owner_id, agent_id);

ALTER TABLE ONLY agents.own_agent_reviews
    ADD CONSTRAINT own_agent_reviews_key_uq UNIQUE (owner_id, idempotency_key);

ALTER TABLE ONLY agents.own_agent_reviews
    ADD CONSTRAINT own_agent_reviews_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_rules
    ADD CONSTRAINT own_agent_rules_key_uq UNIQUE (owner_id, rule_key);

ALTER TABLE ONLY agents.own_agent_rules
    ADD CONSTRAINT own_agent_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_schedules
    ADD CONSTRAINT own_agent_schedules_key_uq UNIQUE (owner_id, create_key);

ALTER TABLE ONLY agents.own_agent_schedules
    ADD CONSTRAINT own_agent_schedules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_session_versions
    ADD CONSTRAINT own_agent_session_versions_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY agents.own_agent_surfaces
    ADD CONSTRAINT own_agent_surfaces_pk PRIMARY KEY (agent_id, surface);

ALTER TABLE ONLY agents.own_agent_test_runs
    ADD CONSTRAINT own_agent_test_runs_key_uq UNIQUE (owner_id, request_key);

ALTER TABLE ONLY agents.own_agent_test_runs
    ADD CONSTRAINT own_agent_test_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_tokens
    ADD CONSTRAINT own_agent_tokens_hash_uq UNIQUE (token_hash);

ALTER TABLE ONLY agents.own_agent_tokens
    ADD CONSTRAINT own_agent_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_trigger_deliveries
    ADD CONSTRAINT own_agent_trigger_deliveries_pkey PRIMARY KEY (trigger_id, envelope_id);

ALTER TABLE ONLY agents.own_agent_triggers
    ADD CONSTRAINT own_agent_triggers_key_uq UNIQUE (owner_id, create_key);

ALTER TABLE ONLY agents.own_agent_triggers
    ADD CONSTRAINT own_agent_triggers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.own_agent_usage_alerts
    ADD CONSTRAINT own_agent_usage_alerts_once_uq UNIQUE (agent_id, month);

ALTER TABLE ONLY agents.own_agent_usage_alerts
    ADD CONSTRAINT own_agent_usage_alerts_pkey PRIMARY KEY (alert_key);

ALTER TABLE ONLY agents.own_agent_usage_limits
    ADD CONSTRAINT own_agent_usage_limits_pkey PRIMARY KEY (agent_id);

ALTER TABLE ONLY agents.own_agent_versions
    ADD CONSTRAINT own_agent_versions_pk PRIMARY KEY (agent_id, version);

ALTER TABLE ONLY agents.own_agents
    ADD CONSTRAINT own_agents_create_key_uq UNIQUE (owner_id, create_key);

ALTER TABLE ONLY agents.own_agents
    ADD CONSTRAINT own_agents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.route_change_audit
    ADD CONSTRAINT route_change_audit_key UNIQUE (business_key);

ALTER TABLE ONLY agents.route_change_audit
    ADD CONSTRAINT route_change_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.route_change_requests
    ADD CONSTRAINT route_change_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.route_change_requests
    ADD CONSTRAINT route_change_requests_request_key UNIQUE (request_id);

ALTER TABLE ONLY agents.route_overrides
    ADD CONSTRAINT route_overrides_pkey PRIMARY KEY (task);

ALTER TABLE ONLY agents.run_webhook_deliveries
    ADD CONSTRAINT run_webhook_deliveries_pkey PRIMARY KEY (event_id, endpoint_id);

ALTER TABLE ONLY agents.run_webhook_endpoints
    ADD CONSTRAINT run_webhook_endpoints_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.selected_sessions
    ADD CONSTRAINT selected_sessions_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY agents.self_freezes_applied
    ADD CONSTRAINT self_freezes_applied_pkey PRIMARY KEY (freeze_id);

ALTER TABLE ONLY agents.session_background_run_steps
    ADD CONSTRAINT session_background_run_steps_pkey PRIMARY KEY (run_id, n);

ALTER TABLE ONLY agents.session_background_run_stop_windows
    ADD CONSTRAINT session_background_run_stop_windows_pkey PRIMARY KEY (run_id, window_id);

ALTER TABLE ONLY agents.session_background_runs
    ADD CONSTRAINT session_background_runs_key_uq UNIQUE (user_id, request_key);

ALTER TABLE ONLY agents.session_background_runs
    ADD CONSTRAINT session_background_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.spend_limit_requests
    ADD CONSTRAINT spend_limit_requests_pkey PRIMARY KEY (user_id, idempotency_key);

ALTER TABLE ONLY agents.spend_reservations
    ADD CONSTRAINT spend_reservations_pkey PRIMARY KEY (user_id, reservation_key);

ALTER TABLE ONLY agents.team_held_actions
    ADD CONSTRAINT team_held_actions_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY agents.team_held_actions
    ADD CONSTRAINT team_held_actions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.team_held_actions
    ADD CONSTRAINT team_held_actions_seq_uq UNIQUE (business_id, seq);

ALTER TABLE ONLY agents.team_pool_allocations
    ADD CONSTRAINT team_pool_allocations_pkey PRIMARY KEY (business_id, member_user_id);

ALTER TABLE ONLY agents.team_pools
    ADD CONSTRAINT team_pools_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY agents.team_pools
    ADD CONSTRAINT team_pools_pkey PRIMARY KEY (business_id);

ALTER TABLE ONLY agents.team_project_members
    ADD CONSTRAINT team_project_members_pkey PRIMARY KEY (project_id, member_user_id);

ALTER TABLE ONLY agents.team_projects
    ADD CONSTRAINT team_projects_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY agents.team_projects
    ADD CONSTRAINT team_projects_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.team_projects
    ADD CONSTRAINT team_projects_seq_uq UNIQUE (business_id, seq);

ALTER TABLE ONLY agents.team_role_grants
    ADD CONSTRAINT team_role_grants_idempotency_key_key UNIQUE (idempotency_key);

ALTER TABLE ONLY agents.team_role_grants
    ADD CONSTRAINT team_role_grants_pkey PRIMARY KEY (business_id, member_user_id, role);

ALTER TABLE ONLY agents.team_sessions
    ADD CONSTRAINT team_sessions_pkey PRIMARY KEY (session_id);

ALTER TABLE ONLY agents.think_claims
    ADD CONSTRAINT think_claims_pkey PRIMARY KEY (session_id, request_id);

ALTER TABLE ONLY agents.usage_records
    ADD CONSTRAINT usage_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY agents.usage_windows
    ADD CONSTRAINT usage_windows_pkey PRIMARY KEY (session_id, window_id);

ALTER TABLE ONLY agents.user_spend_limits
    ADD CONSTRAINT user_spend_limits_pkey PRIMARY KEY (user_id);

CREATE UNIQUE INDEX agent_actions_session_sequence_idx ON agents.agent_actions USING btree (session_id, sequence);

CREATE INDEX agent_actions_status_idx ON agents.agent_actions USING btree (status, occurred_at);

CREATE INDEX agent_actions_time_idx ON agents.agent_actions USING btree (occurred_at);

CREATE INDEX agent_actions_user_time_idx ON agents.agent_actions USING btree (user_id, occurred_at);

CREATE INDEX agent_alerts_created_idx ON agents.agent_alerts USING btree (created_at DESC, id);

CREATE INDEX agent_alerts_pending_idx ON agents.agent_alerts USING btree (created_at) WHERE (delivery = 'pending'::text);

CREATE INDEX agent_definitions_enabled_idx ON agents.agent_definitions USING btree (enabled);

CREATE INDEX agent_fleet_audit_ref_idx ON agents.agent_fleet_audit USING btree (agent_ref, at);

CREATE INDEX agent_log_reads_subject_idx ON agents.agent_log_reads USING btree (subject_id, read_at);

CREATE INDEX agent_sessions_status_idx ON agents.agent_sessions USING btree (status);

CREATE INDEX agent_sessions_user_idx ON agents.agent_sessions USING btree (user_id, opened_at);

CREATE INDEX agent_transcripts_expires_idx ON agents.agent_transcripts USING btree (expires_at);

CREATE INDEX event_outbox_ready_idx ON agents.event_outbox USING btree (next_attempt_at, seq) WHERE (published_at IS NULL);

CREATE INDEX navigator_approval_requests_session_idx ON agents.navigator_approval_requests USING btree (user_id, session_id, created_at DESC);

CREATE INDEX navigator_onchain_bindings_user_idx ON agents.navigator_onchain_bindings USING btree (user_id, created_at DESC);

CREATE INDEX navigator_orders_grant_idx ON agents.navigator_orders USING btree (user_id, chain_id, account, spec_hash);

CREATE INDEX navigator_orders_session_idx ON agents.navigator_orders USING btree (user_id, session_id, created_at DESC);

CREATE INDEX own_agent_account_access_agent_idx ON agents.own_agent_account_access USING btree (owner_id, agent_id) WHERE (ended_at IS NULL);

CREATE UNIQUE INDEX own_agent_account_access_grant_uq ON agents.own_agent_account_access USING btree (owner_id, grant_key, sub_account);

CREATE INDEX own_agent_approval_requests_agent_idx ON agents.own_agent_approval_requests USING btree (owner_id, agent_id, created_at DESC);

CREATE INDEX own_agent_approval_requests_owner_idx ON agents.own_agent_approval_requests USING btree (owner_id, created_at DESC, id);

CREATE INDEX own_agent_approval_requests_unpublished_idx ON agents.own_agent_approval_requests USING btree (created_at) WHERE (published_at IS NULL);

CREATE INDEX own_agent_auto_runs_claimed_idx ON agents.own_agent_auto_runs USING btree (updated_at) WHERE (state = 'claimed'::text);

CREATE INDEX own_agent_auto_runs_source_idx ON agents.own_agent_auto_runs USING btree (source_id, created_at DESC);

CREATE INDEX own_agent_background_runs_agent_idx ON agents.own_agent_background_runs USING btree (owner_id, agent_id, started_at DESC);

CREATE INDEX own_agent_background_runs_running_idx ON agents.own_agent_background_runs USING btree (state) WHERE (state = 'running'::text);

CREATE INDEX own_agent_co_owners_co_owner_idx ON agents.own_agent_co_owners USING btree (co_owner_id);

CREATE INDEX own_agent_eval_runs_agent_idx ON agents.own_agent_eval_runs USING btree (owner_id, agent_id, created_at DESC);

CREATE INDEX own_agent_limits_owner_idx ON agents.own_agent_limits USING btree (owner_id);

CREATE INDEX own_agent_memory_agent_idx ON agents.own_agent_memory USING btree (owner_id, agent_id, created_at);

CREATE UNIQUE INDEX own_agent_memory_key_uq ON agents.own_agent_memory USING btree (owner_id, item_key);

CREATE INDEX own_agent_payment_methods_owner_idx ON agents.own_agent_payment_methods USING btree (owner_id);

CREATE INDEX own_agent_policy_rules_agent_idx ON agents.own_agent_policy_rules USING btree (owner_id, agent_id);

CREATE UNIQUE INDEX own_agent_policy_rules_live_uq ON agents.own_agent_policy_rules USING btree (owner_id, rule_key) WHERE (removed_at IS NULL);

CREATE INDEX own_agent_reviews_agent_idx ON agents.own_agent_reviews USING btree (owner_id, agent_id, created_at DESC, id);

CREATE INDEX own_agent_rules_agent_idx ON agents.own_agent_rules USING btree (owner_id, agent_id);

CREATE INDEX own_agent_schedules_agent_idx ON agents.own_agent_schedules USING btree (owner_id, agent_id, created_at DESC);

CREATE INDEX own_agent_schedules_due_idx ON agents.own_agent_schedules USING btree (next_due_at) WHERE (state = 'active'::text);

CREATE INDEX own_agent_test_runs_agent_idx ON agents.own_agent_test_runs USING btree (owner_id, agent_id, created_at DESC);

CREATE UNIQUE INDEX own_agent_tokens_live_uq ON agents.own_agent_tokens USING btree (agent_id) WHERE (revoked_at IS NULL);

CREATE INDEX own_agent_tokens_owner_idx ON agents.own_agent_tokens USING btree (owner_id, agent_id, issued_at DESC);

CREATE INDEX own_agent_trigger_deliveries_trigger_idx ON agents.own_agent_trigger_deliveries USING btree (trigger_id, received_at DESC);

CREATE INDEX own_agent_triggers_agent_idx ON agents.own_agent_triggers USING btree (owner_id, agent_id, created_at DESC);

CREATE INDEX own_agent_triggers_subject_idx ON agents.own_agent_triggers USING btree (subject, owner_id) WHERE (state = 'active'::text);

CREATE INDEX own_agent_usage_alerts_unpublished_idx ON agents.own_agent_usage_alerts USING btree (owner_id) WHERE (published_at IS NULL);

CREATE INDEX own_agent_usage_limits_owner_idx ON agents.own_agent_usage_limits USING btree (owner_id);

CREATE INDEX own_agents_owner_idx ON agents.own_agents USING btree (owner_id, created_at);

CREATE INDEX route_change_audit_at_idx ON agents.route_change_audit USING btree (at DESC, id DESC);

CREATE UNIQUE INDEX route_change_requests_one_pending_idx ON agents.route_change_requests USING btree (task) WHERE (status = 'pending'::text);

CREATE INDEX run_webhook_deliveries_due_idx ON agents.run_webhook_deliveries USING btree (next_attempt_at) WHERE (state = 'pending'::text);

CREATE INDEX run_webhook_deliveries_user_idx ON agents.run_webhook_deliveries USING btree (user_id, created_at DESC);

CREATE INDEX run_webhook_endpoints_user_idx ON agents.run_webhook_endpoints USING btree (user_id, created_at);

CREATE INDEX self_freezes_applied_user_idx ON agents.self_freezes_applied USING btree (user_id, applied_at DESC);

CREATE INDEX session_background_runs_live_idx ON agents.session_background_runs USING btree (updated_at) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text, 'paused'::text]));

CREATE INDEX session_background_runs_unannounced_idx ON agents.session_background_runs USING btree (finished_at) WHERE ((state = 'completed'::text) AND (notice_published_at IS NULL));

CREATE INDEX spend_reservations_period_idx ON agents.spend_reservations USING btree (user_id, created_at);

CREATE INDEX spend_reservations_session_idx ON agents.spend_reservations USING btree (user_id, session_id);

CREATE INDEX team_projects_business_idx ON agents.team_projects USING btree (business_id, created_at);

CREATE INDEX team_sessions_business_idx ON agents.team_sessions USING btree (business_id, member_user_id);

CREATE UNIQUE INDEX usage_records_request_idx ON agents.usage_records USING btree (session_id, request_id);

CREATE INDEX usage_records_window_idx ON agents.usage_records USING btree (session_id, window_id);

CREATE INDEX usage_windows_unsealed_idx ON agents.usage_windows USING btree (sealed_at);

CREATE TRIGGER agent_actions_no_delete BEFORE DELETE ON agents.agent_actions FOR EACH ROW EXECUTE FUNCTION agents.agent_actions_append_only();

CREATE TRIGGER agent_actions_no_update BEFORE UPDATE ON agents.agent_actions FOR EACH ROW EXECUTE FUNCTION agents.agent_actions_append_only();

CREATE TRIGGER agent_fleet_audit_no_delete BEFORE DELETE ON agents.agent_fleet_audit FOR EACH ROW EXECUTE FUNCTION agents.agent_fleet_audit_append_only();

CREATE TRIGGER agent_fleet_audit_no_update BEFORE UPDATE ON agents.agent_fleet_audit FOR EACH ROW EXECUTE FUNCTION agents.agent_fleet_audit_append_only();

CREATE TRIGGER agent_log_reads_no_delete BEFORE DELETE ON agents.agent_log_reads FOR EACH ROW EXECUTE FUNCTION agents.agent_log_reads_append_only();

CREATE TRIGGER agent_log_reads_no_update BEFORE UPDATE ON agents.agent_log_reads FOR EACH ROW EXECUTE FUNCTION agents.agent_log_reads_append_only();

CREATE TRIGGER own_agent_versions_immutable_trg BEFORE UPDATE ON agents.own_agent_versions FOR EACH ROW EXECUTE FUNCTION agents.own_agent_versions_immutable();

CREATE TRIGGER usage_records_no_late_usage BEFORE INSERT ON agents.usage_records FOR EACH ROW EXECUTE FUNCTION agents.usage_records_reject_sealed();

CREATE TRIGGER usage_windows_seal_once BEFORE UPDATE ON agents.usage_windows FOR EACH ROW EXECUTE FUNCTION agents.usage_windows_seal_once();

ALTER TABLE ONLY agents.agent_actions
    ADD CONSTRAINT agent_actions_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.agent_alerts
    ADD CONSTRAINT agent_alerts_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES agents.agent_alert_rules(id);

ALTER TABLE ONLY agents.agent_log_reads
    ADD CONSTRAINT agent_log_reads_action_id_fkey FOREIGN KEY (action_id) REFERENCES agents.agent_actions(id);

ALTER TABLE ONLY agents.agent_place_intents
    ADD CONSTRAINT agent_place_intents_action_id_fkey FOREIGN KEY (action_id) REFERENCES agents.agent_actions(id);

ALTER TABLE ONLY agents.agent_place_intents
    ADD CONSTRAINT agent_place_intents_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.agent_run_events
    ADD CONSTRAINT agent_run_events_run_id_fkey FOREIGN KEY (run_id) REFERENCES agents.agent_runs(id);

ALTER TABLE ONLY agents.agent_runs
    ADD CONSTRAINT agent_runs_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.agent_transcripts
    ADD CONSTRAINT agent_transcripts_action_id_fkey FOREIGN KEY (action_id) REFERENCES agents.agent_actions(id);

ALTER TABLE ONLY agents.coach_runs
    ADD CONSTRAINT coach_runs_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.navigator_approval_requests
    ADD CONSTRAINT navigator_approval_requests_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.navigator_orders
    ADD CONSTRAINT navigator_orders_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.own_agent_account_access
    ADD CONSTRAINT own_agent_account_access_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_approval_requests
    ADD CONSTRAINT own_agent_approval_requests_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_approval_requests
    ADD CONSTRAINT own_agent_approval_requests_replaced_by_fkey FOREIGN KEY (replaced_by) REFERENCES agents.own_agent_approval_requests(id);

ALTER TABLE ONLY agents.own_agent_approval_requests
    ADD CONSTRAINT own_agent_approval_requests_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES agents.own_agent_rules(id);

ALTER TABLE ONLY agents.own_agent_auto_runs
    ADD CONSTRAINT own_agent_auto_runs_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_background_runs
    ADD CONSTRAINT own_agent_background_runs_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_co_owners
    ADD CONSTRAINT own_agent_co_owners_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_consents
    ADD CONSTRAINT own_agent_consents_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_data_controls
    ADD CONSTRAINT own_agent_data_controls_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_eval_cases
    ADD CONSTRAINT own_agent_eval_cases_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_eval_runs
    ADD CONSTRAINT own_agent_eval_runs_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_limits
    ADD CONSTRAINT own_agent_limits_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_memory
    ADD CONSTRAINT own_agent_memory_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_payment_methods
    ADD CONSTRAINT own_agent_payment_methods_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_policy_rules
    ADD CONSTRAINT own_agent_policy_rules_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_policy_settings
    ADD CONSTRAINT own_agent_policy_settings_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_reviewer_settings
    ADD CONSTRAINT own_agent_reviewer_settings_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_reviews
    ADD CONSTRAINT own_agent_reviews_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_reviews
    ADD CONSTRAINT own_agent_reviews_approval_request_id_fkey FOREIGN KEY (approval_request_id) REFERENCES agents.own_agent_approval_requests(id);

ALTER TABLE ONLY agents.own_agent_rules
    ADD CONSTRAINT own_agent_rules_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_schedules
    ADD CONSTRAINT own_agent_schedules_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_session_versions
    ADD CONSTRAINT own_agent_session_versions_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_surfaces
    ADD CONSTRAINT own_agent_surfaces_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_surfaces
    ADD CONSTRAINT own_agent_surfaces_version_fk FOREIGN KEY (agent_id, version) REFERENCES agents.own_agent_versions(agent_id, version);

ALTER TABLE ONLY agents.own_agent_test_runs
    ADD CONSTRAINT own_agent_test_runs_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_tokens
    ADD CONSTRAINT own_agent_tokens_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_trigger_deliveries
    ADD CONSTRAINT own_agent_trigger_deliveries_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_trigger_deliveries
    ADD CONSTRAINT own_agent_trigger_deliveries_trigger_id_fkey FOREIGN KEY (trigger_id) REFERENCES agents.own_agent_triggers(id);

ALTER TABLE ONLY agents.own_agent_triggers
    ADD CONSTRAINT own_agent_triggers_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_usage_alerts
    ADD CONSTRAINT own_agent_usage_alerts_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_usage_limits
    ADD CONSTRAINT own_agent_usage_limits_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.own_agent_versions
    ADD CONSTRAINT own_agent_versions_agent_id_fkey FOREIGN KEY (agent_id) REFERENCES agents.own_agents(id);

ALTER TABLE ONLY agents.route_change_audit
    ADD CONSTRAINT route_change_audit_change_id_fkey FOREIGN KEY (change_id) REFERENCES agents.route_change_requests(id);

ALTER TABLE ONLY agents.route_overrides
    ADD CONSTRAINT route_overrides_change_id_fkey FOREIGN KEY (change_id) REFERENCES agents.route_change_requests(id);

ALTER TABLE ONLY agents.run_webhook_deliveries
    ADD CONSTRAINT run_webhook_deliveries_endpoint_id_fkey FOREIGN KEY (endpoint_id) REFERENCES agents.run_webhook_endpoints(id);

ALTER TABLE ONLY agents.selected_sessions
    ADD CONSTRAINT selected_sessions_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id) ON DELETE CASCADE;

ALTER TABLE ONLY agents.session_background_run_steps
    ADD CONSTRAINT session_background_run_steps_run_id_fkey FOREIGN KEY (run_id) REFERENCES agents.session_background_runs(id);

ALTER TABLE ONLY agents.session_background_runs
    ADD CONSTRAINT session_background_runs_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.spend_reservations
    ADD CONSTRAINT spend_reservations_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.team_pool_allocations
    ADD CONSTRAINT team_pool_allocations_business_id_fkey FOREIGN KEY (business_id) REFERENCES agents.team_pools(business_id);

ALTER TABLE ONLY agents.team_project_members
    ADD CONSTRAINT team_project_members_project_id_fkey FOREIGN KEY (project_id) REFERENCES agents.team_projects(id);

ALTER TABLE ONLY agents.team_sessions
    ADD CONSTRAINT team_sessions_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.think_claims
    ADD CONSTRAINT think_claims_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);

ALTER TABLE ONLY agents.usage_records
    ADD CONSTRAINT usage_records_window_fk FOREIGN KEY (session_id, window_id) REFERENCES agents.usage_windows(session_id, window_id);

ALTER TABLE ONLY agents.usage_windows
    ADD CONSTRAINT usage_windows_session_id_fkey FOREIGN KEY (session_id) REFERENCES agents.agent_sessions(id);
