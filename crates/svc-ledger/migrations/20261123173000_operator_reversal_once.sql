-- svc-ledger: the whole database as of 34 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE ledger.account_kind AS ENUM (
    'available',
    'hold',
    'escrow',
    'stake',
    'collateral'
);

CREATE TYPE ledger.asset_kind AS ENUM (
    'crypto',
    'fiat',
    'native',
    'commodity'
);

CREATE TYPE ledger.direction AS ENUM (
    'debit',
    'credit'
);

CREATE TYPE ledger.owner_type AS ENUM (
    'user',
    'subaccount',
    'module',
    'house',
    'treasury'
);

CREATE FUNCTION ledger.account_metadata_changes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'account_metadata_changes is append-only: % refused', TG_OP
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION ledger.asset_edits_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'asset_edits is append-only: % refused', TG_OP
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION ledger.ledger_journal_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % refused (posted ledger history cannot be changed; use a reversing post)',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION ledger.ledger_journal_no_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: TRUNCATE refused (posted ledger history cannot be erased)',
    TG_TABLE_NAME
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION ledger.ledger_posted_keys_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'ledger_posted_keys is append-only'
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION ledger.ledger_tx_key_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key
     OR NEW.meta IS DISTINCT FROM OLD.meta THEN
    RAISE EXCEPTION 'ledger_tx idempotency_key and meta are immutable'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION ledger.ledger_tx_must_balance() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  bad_asset text;
  bad_sum numeric;
BEGIN
  SELECT e.asset_id,
         SUM(CASE WHEN e.direction = 'debit' THEN e.amount ELSE -e.amount END)
    INTO bad_asset, bad_sum
    FROM "ledger"."ledger_entries" e
   WHERE e.tx_id = NEW.tx_id
   GROUP BY e.asset_id
  HAVING SUM(CASE WHEN e.direction = 'debit' THEN e.amount ELSE -e.amount END) <> 0
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'ledger_tx % does not balance: asset % nets to % (debits must equal credits per asset)',
      NEW.tx_id, bad_asset, bad_sum
      USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE FUNCTION ledger.operator_access_log_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'operator_access_log is append-only: % refused', TG_OP
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION ledger.reconciliation_control_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'reconciliation_control_audit is append-only: % refused', TG_OP
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION ledger.reconciliation_control_runs_no_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'reconciliation control runs cannot be removed'
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION ledger.reconciliation_controls_no_delete() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'reconciliation controls cannot be removed'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.builtin AND NEW.builtin_key IS DISTINCT FROM OLD.builtin_key THEN
    RAISE EXCEPTION 'built-in reconciliation controls cannot be removed'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'reconciliation controls cannot be removed'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE ledger.account_metadata (
    account_id uuid NOT NULL,
    key text NOT NULL,
    value text,
    revision integer NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_by text NOT NULL,
    CONSTRAINT account_metadata_key_ck CHECK ((key ~ '^[a-z][a-z0-9_.:-]{0,63}$'::text)),
    CONSTRAINT account_metadata_revision_ck CHECK ((revision >= 1)),
    CONSTRAINT account_metadata_value_ck CHECK (((value IS NULL) OR ((length(value) >= 1) AND (length(value) <= 500))))
);

CREATE TABLE ledger.account_metadata_changes (
    seq bigint NOT NULL,
    account_id uuid NOT NULL,
    key text NOT NULL,
    action text NOT NULL,
    before text,
    after text,
    revision integer NOT NULL,
    requester_id text NOT NULL,
    approver_id text,
    approval_id text,
    reason text NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT account_metadata_changes_action_ck CHECK ((action = ANY (ARRAY['set'::text, 'delete'::text]))),
    CONSTRAINT account_metadata_changes_reason_ck CHECK (((length(reason) >= 12) AND (length(reason) <= 500))),
    CONSTRAINT account_metadata_changes_requester_ck CHECK ((length(requester_id) > 0)),
    CONSTRAINT account_metadata_changes_shape_ck CHECK ((((action = 'set'::text) AND (after IS NOT NULL) AND (approval_id IS NULL) AND (approver_id IS NULL)) OR ((action = 'delete'::text) AND (after IS NULL) AND (before IS NOT NULL) AND (approval_id IS NOT NULL) AND (approver_id IS NOT NULL) AND (approver_id <> requester_id))))
);

CREATE SEQUENCE ledger.account_metadata_changes_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ledger.account_metadata_changes_seq_seq OWNED BY ledger.account_metadata_changes.seq;

CREATE TABLE ledger.accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_type ledger.owner_type NOT NULL,
    owner_id text NOT NULL,
    asset_id text NOT NULL,
    kind ledger.account_kind NOT NULL,
    balance numeric(38,18) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    purpose text DEFAULT ''::text NOT NULL,
    CONSTRAINT accounts_lock_purposed_ck CHECK ((((kind = 'available'::ledger.account_kind) AND (purpose = ''::text)) OR ((kind <> 'available'::ledger.account_kind) AND (purpose = btrim(purpose, ((((((((((((((((((((E' \t\n\r\f'::text || chr(11)) || chr(160)) || chr(5760)) || chr(8192)) || chr(8193)) || chr(8194)) || chr(8195)) || chr(8196)) || chr(8197)) || chr(8198)) || chr(8199)) || chr(8200)) || chr(8201)) || chr(8202)) || chr(8232)) || chr(8233)) || chr(8239)) || chr(8287)) || chr(12288)) || chr(65279)))) AND (length(purpose) > 0) AND (purpose !~~ 'legacy:%'::text)))),
    CONSTRAINT accounts_non_negative_ck CHECK (((owner_type = 'treasury'::ledger.owner_type) OR (balance >= (0)::numeric))),
    CONSTRAINT accounts_owner_id_space_ck CHECK (
CASE
    WHEN (owner_type = ANY (ARRAY['user'::ledger.owner_type, 'subaccount'::ledger.owner_type])) THEN (owner_id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text)
    ELSE ((owner_id ~ '^[a-z][a-z0-9_-]*(:[A-Za-z0-9._-]+)*$'::text) AND (owner_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text))
END),
    CONSTRAINT accounts_purpose_len_ck CHECK ((length(purpose) <= 128))
);

CREATE TABLE ledger.asset_edits (
    operation_id text NOT NULL,
    approval_id text NOT NULL,
    asset_id text NOT NULL,
    revision integer NOT NULL,
    requester_id text NOT NULL,
    approver_id text NOT NULL,
    operator_id text NOT NULL,
    edit jsonb NOT NULL,
    applied_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT asset_edits_distinct_pair_ck CHECK ((requester_id <> approver_id))
);

CREATE TABLE ledger.assets (
    id text NOT NULL,
    kind ledger.asset_kind NOT NULL,
    decimals integer DEFAULT 18 NOT NULL,
    active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    "precision" integer,
    networks jsonb DEFAULT '[]'::jsonb NOT NULL,
    default_network_id text,
    allowed_actions text[] DEFAULT '{}'::text[] NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    revision integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT assets_allowed_actions_ck CHECK ((allowed_actions <@ ARRAY['deposit'::text, 'withdraw'::text, 'trade'::text, 'transfer'::text])),
    CONSTRAINT assets_networks_array_ck CHECK ((jsonb_typeof(networks) = 'array'::text)),
    CONSTRAINT assets_precision_ck CHECK ((("precision" IS NULL) OR (("precision" >= 0) AND ("precision" <= 18)))),
    CONSTRAINT assets_revision_ck CHECK ((revision >= 0)),
    CONSTRAINT assets_state_ck CHECK ((state = ANY (ARRAY['active'::text, 'halted'::text, 'retired'::text])))
);

CREATE TABLE ledger.balance_snapshots (
    id bigint NOT NULL,
    account_id uuid NOT NULL,
    as_of timestamp with time zone NOT NULL,
    balance numeric(38,18) NOT NULL,
    through_entry_id text,
    chain_tip_seq bigint,
    chain_tip_hash text
);

CREATE SEQUENCE ledger.balance_snapshots_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ledger.balance_snapshots_id_seq OWNED BY ledger.balance_snapshots.id;

CREATE TABLE ledger.chain_tip (
    id boolean DEFAULT true NOT NULL,
    hash text,
    seq bigint DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT chain_tip_singleton_ck CHECK ((id = true))
);

CREATE TABLE ledger.ledger_entries (
    id bigint NOT NULL,
    tx_id uuid NOT NULL,
    account_id uuid NOT NULL,
    asset_id text NOT NULL,
    direction ledger.direction NOT NULL,
    amount numeric(38,18) NOT NULL,
    balance_after numeric(38,18) NOT NULL,
    CONSTRAINT ledger_entries_positive_ck CHECK ((amount > (0)::numeric))
);

CREATE SEQUENCE ledger.ledger_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ledger.ledger_entries_id_seq OWNED BY ledger.ledger_entries.id;

CREATE TABLE ledger.ledger_freeze_outbox (
    switch_seq bigint NOT NULL,
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    payload jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT ledger_freeze_outbox_payload_ck CHECK (COALESCE(((jsonb_typeof(payload) = 'object'::text) AND (jsonb_typeof((payload -> 'frozen'::text)) = 'boolean'::text) AND (jsonb_typeof((payload -> 'actor'::text)) = 'string'::text) AND (length((payload ->> 'actor'::text)) > 0) AND (jsonb_typeof((payload -> 'changedAt'::text)) = 'string'::text) AND (length((payload ->> 'changedAt'::text)) > 0) AND ((((payload ->> 'frozen'::text) = 'false'::text) AND (jsonb_typeof((payload -> 'reason'::text)) = 'null'::text)) OR (((payload ->> 'frozen'::text) = 'true'::text) AND (jsonb_typeof((payload -> 'reason'::text)) = 'string'::text) AND (length((payload ->> 'reason'::text)) > 0)))), false))
);

CREATE SEQUENCE ledger.ledger_freeze_outbox_switch_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ledger.ledger_freeze_outbox_switch_seq_seq OWNED BY ledger.ledger_freeze_outbox.switch_seq;

CREATE TABLE ledger.ledger_posted_keys (
    idempotency_key text NOT NULL,
    tx_id uuid NOT NULL,
    posted_hash text NOT NULL,
    posted_meta jsonb NOT NULL,
    request_fingerprint text
);

CREATE TABLE ledger.ledger_tx (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    seq bigint NOT NULL,
    idempotency_key text NOT NULL,
    module text NOT NULL,
    reason text NOT NULL,
    meta jsonb DEFAULT '{}'::jsonb NOT NULL,
    posted_at timestamp with time zone DEFAULT now() NOT NULL,
    hash text NOT NULL,
    previous_hash text,
    CONSTRAINT ledger_tx_idempotency_key_len_ck CHECK ((length(idempotency_key) >= 8))
);

CREATE TABLE ledger.ledger_tx_outbox (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tx_id uuid NOT NULL,
    payload jsonb NOT NULL,
    correlation_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT ledger_tx_outbox_amount_string_ck CHECK (
CASE
    WHEN ((jsonb_typeof(payload) = 'object'::text) AND (jsonb_typeof((payload -> 'entries'::text)) = 'array'::text)) THEN (jsonb_array_length(jsonb_path_query_array(payload, 'strict $."entries"[*]?(((@.type() == "object" && exists (@."amount")) && @."amount".type() == "string") && @."amount" like_regex "^-?[0-9]+([.][0-9]+)?$")'::jsonpath, '{}'::jsonb, true)) = jsonb_array_length((payload -> 'entries'::text)))
    ELSE false
END)
);

CREATE SEQUENCE ledger.ledger_tx_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ledger.ledger_tx_seq_seq OWNED BY ledger.ledger_tx.seq;

CREATE TABLE ledger.operator_access_log (
    id bigint NOT NULL,
    actor_id text NOT NULL,
    action text NOT NULL,
    target_owner_type text NOT NULL,
    target_owner_id text NOT NULL,
    request_id text,
    accessed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT operator_access_log_action_ck CHECK ((action = ANY (ARRAY['owner_balances.read'::text, 'transaction.read'::text, 'trace.read'::text, 'transactions.list'::text, 'accounts.search'::text, 'account_metadata.read'::text]))),
    CONSTRAINT operator_access_log_actor_ck CHECK ((length(actor_id) > 0))
);

CREATE SEQUENCE ledger.operator_access_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ledger.operator_access_log_id_seq OWNED BY ledger.operator_access_log.id;

CREATE TABLE ledger.posting_freeze (
    id boolean DEFAULT true NOT NULL,
    frozen boolean DEFAULT false NOT NULL,
    reason text,
    actor text,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT posting_freeze_attributed_ck CHECK (((frozen = false) OR ((length(COALESCE(reason, ''::text)) > 0) AND (length(COALESCE(actor, ''::text)) > 0)))),
    CONSTRAINT posting_freeze_singleton_ck CHECK ((id = true))
);

CREATE TABLE ledger.reconcile_runs (
    id bigint NOT NULL,
    started_at timestamp with time zone NOT NULL,
    finished_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    outcome text NOT NULL,
    kind text DEFAULT 'full'::text NOT NULL,
    through_seq bigint,
    through_entry_id text,
    tip_hash text,
    error_code text,
    detail jsonb,
    CONSTRAINT reconcile_runs_kind_ck CHECK ((kind = ANY (ARRAY['full'::text, 'incremental'::text]))),
    CONSTRAINT reconcile_runs_ok_has_tip_ck CHECK (((outcome <> 'ok'::text) OR (through_seq IS NOT NULL))),
    CONSTRAINT reconcile_runs_outcome_ck CHECK ((outcome = ANY (ARRAY['ok'::text, 'mismatch'::text, 'incomplete'::text])))
);

CREATE SEQUENCE ledger.reconcile_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ledger.reconcile_runs_id_seq OWNED BY ledger.reconcile_runs.id;

CREATE TABLE ledger.reconciliation_control_audit (
    id bigint NOT NULL,
    control_id uuid NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    action text NOT NULL,
    request_id text,
    detail jsonb NOT NULL,
    recorded_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT reconciliation_control_audit_action_ck CHECK ((action = ANY (ARRAY['define'::text, 'update'::text, 'run'::text]))),
    CONSTRAINT reconciliation_control_audit_actor_ck CHECK ((length(actor_id) > 0)),
    CONSTRAINT reconciliation_control_audit_detail_ck CHECK ((jsonb_typeof(detail) = 'object'::text)),
    CONSTRAINT reconciliation_control_audit_reason_ck CHECK ((length(reason) > 0))
);

CREATE SEQUENCE ledger.reconciliation_control_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE ledger.reconciliation_control_audit_id_seq OWNED BY ledger.reconciliation_control_audit.id;

CREATE TABLE ledger.reconciliation_control_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    control_id uuid NOT NULL,
    operation_id text,
    fingerprint text NOT NULL,
    status text NOT NULL,
    phase text DEFAULT ''::text NOT NULL,
    error_code text DEFAULT ''::text NOT NULL,
    as_of timestamp with time zone NOT NULL,
    read_at timestamp with time zone NOT NULL,
    margin text NOT NULL,
    sources jsonb NOT NULL,
    evidence jsonb DEFAULT '{}'::jsonb NOT NULL,
    outside_side text NOT NULL,
    period_start timestamp with time zone NOT NULL,
    period_end timestamp with time zone NOT NULL,
    actor_id text NOT NULL,
    reason text NOT NULL,
    started_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT reconciliation_control_runs_actor_ck CHECK ((length(actor_id) > 0)),
    CONSTRAINT reconciliation_control_runs_evidence_ck CHECK ((jsonb_typeof(evidence) = 'object'::text)),
    CONSTRAINT reconciliation_control_runs_fingerprint_ck CHECK ((length(fingerprint) > 0)),
    CONSTRAINT reconciliation_control_runs_margin_ck CHECK (((margin = 'unset'::text) OR (margin ~ '^[0-9]+([.][0-9]{1,18})?$'::text))),
    CONSTRAINT reconciliation_control_runs_outside_ck CHECK ((outside_side = ANY (ARRAY['unset'::text, 'snapshot'::text, 'unavailable'::text, 'not_applicable'::text]))),
    CONSTRAINT reconciliation_control_runs_reason_ck CHECK ((length(reason) >= 12)),
    CONSTRAINT reconciliation_control_runs_sources_ck CHECK ((jsonb_typeof(sources) = 'object'::text)),
    CONSTRAINT reconciliation_control_runs_status_ck CHECK ((status = ANY (ARRAY['started'::text, 'PASS'::text, 'FAIL'::text, 'ERROR'::text, 'UNSET'::text, 'NOTHING_TO_COMPARE'::text])))
);

CREATE TABLE ledger.reconciliation_controls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    builtin boolean DEFAULT false NOT NULL,
    builtin_key text,
    template text NOT NULL,
    check_kind text,
    state text DEFAULT 'draft'::text NOT NULL,
    explanation text DEFAULT ''::text NOT NULL,
    labels jsonb DEFAULT '[]'::jsonb NOT NULL,
    schedule jsonb,
    severity text,
    period text,
    tolerance jsonb,
    margin text,
    account_set jsonb NOT NULL,
    threshold jsonb,
    version integer DEFAULT 1 NOT NULL,
    defined_by text NOT NULL,
    defined_reason text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    resumed_at timestamp with time zone,
    CONSTRAINT reconciliation_controls_account_set_ck CHECK ((jsonb_typeof(account_set) = 'object'::text)),
    CONSTRAINT reconciliation_controls_builtin_active_ck CHECK (((builtin = false) OR (state = 'active'::text))),
    CONSTRAINT reconciliation_controls_builtin_key_ck CHECK (((builtin = false) OR (builtin_key IS NOT NULL))),
    CONSTRAINT reconciliation_controls_check_kind_ck CHECK (((check_kind IS NULL) OR (check_kind = ANY (ARRAY['replay'::text, 'chain'::text, 'netting'::text, 'replay_and_netting'::text])))),
    CONSTRAINT reconciliation_controls_defined_by_ck CHECK ((length(defined_by) > 0)),
    CONSTRAINT reconciliation_controls_defined_reason_ck CHECK ((length(defined_reason) >= 12)),
    CONSTRAINT reconciliation_controls_explanation_ck CHECK ((length(explanation) <= 2000)),
    CONSTRAINT reconciliation_controls_labels_ck CHECK ((jsonb_typeof(labels) = 'array'::text)),
    CONSTRAINT reconciliation_controls_margin_ck CHECK (((margin IS NULL) OR (margin ~ '^[0-9]+([.][0-9]{1,18})?$'::text))),
    CONSTRAINT reconciliation_controls_period_ck CHECK (((period IS NULL) OR (period = ANY (ARRAY['hour'::text, 'day'::text, 'iso_week'::text, 'month'::text])))),
    CONSTRAINT reconciliation_controls_schedule_ck CHECK (((schedule IS NULL) OR (jsonb_typeof(schedule) = 'object'::text))),
    CONSTRAINT reconciliation_controls_severity_ck CHECK (((severity IS NULL) OR (severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text])))),
    CONSTRAINT reconciliation_controls_state_ck CHECK ((state = ANY (ARRAY['draft'::text, 'active'::text, 'paused'::text, 'retired'::text]))),
    CONSTRAINT reconciliation_controls_template_ck CHECK ((template = ANY (ARRAY['ledger_invariant'::text, 'outside_balance'::text, 'threshold'::text, 'source_parity'::text]))),
    CONSTRAINT reconciliation_controls_threshold_ck CHECK (((threshold IS NULL) OR (jsonb_typeof(threshold) = 'object'::text))),
    CONSTRAINT reconciliation_controls_tolerance_ck CHECK (((tolerance IS NULL) OR (jsonb_typeof(tolerance) = 'object'::text))),
    CONSTRAINT reconciliation_controls_version_ck CHECK ((version >= 1))
);

ALTER TABLE ONLY ledger.account_metadata_changes ALTER COLUMN seq SET DEFAULT nextval('ledger.account_metadata_changes_seq_seq'::regclass);

ALTER TABLE ONLY ledger.balance_snapshots ALTER COLUMN id SET DEFAULT nextval('ledger.balance_snapshots_id_seq'::regclass);

ALTER TABLE ONLY ledger.ledger_entries ALTER COLUMN id SET DEFAULT nextval('ledger.ledger_entries_id_seq'::regclass);

ALTER TABLE ONLY ledger.ledger_freeze_outbox ALTER COLUMN switch_seq SET DEFAULT nextval('ledger.ledger_freeze_outbox_switch_seq_seq'::regclass);

ALTER TABLE ONLY ledger.ledger_tx ALTER COLUMN seq SET DEFAULT nextval('ledger.ledger_tx_seq_seq'::regclass);

ALTER TABLE ONLY ledger.operator_access_log ALTER COLUMN id SET DEFAULT nextval('ledger.operator_access_log_id_seq'::regclass);

ALTER TABLE ONLY ledger.reconcile_runs ALTER COLUMN id SET DEFAULT nextval('ledger.reconcile_runs_id_seq'::regclass);

ALTER TABLE ONLY ledger.reconciliation_control_audit ALTER COLUMN id SET DEFAULT nextval('ledger.reconciliation_control_audit_id_seq'::regclass);

INSERT INTO ledger.assets (id, kind, decimals, active, created_at, "precision", networks, default_network_id, allowed_actions, state, revision, updated_at) VALUES
	('BTC', 'crypto', 8, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('ETH', 'crypto', 18, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('USDT', 'crypto', 6, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('USDC', 'crypto', 6, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('IFC', 'native', 18, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('USD', 'fiat', 2, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('EUR', 'fiat', 2, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('GBP', 'fiat', 2, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('JPY', 'fiat', 2, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('CHF', 'fiat', 2, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('CAD', 'fiat', 2, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('AUD', 'fiat', 2, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('XAU', 'commodity', 8, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('XAG', 'commodity', 8, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('WTI', 'commodity', 8, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('BRENT', 'commodity', 8, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now()),
	('NATGAS', 'commodity', 8, true, now(), NULL, '[]', NULL, '{}', 'active', 0, now());

INSERT INTO ledger.chain_tip (id, hash, seq, updated_at) VALUES
	(true, NULL, 0, now());

INSERT INTO ledger.posting_freeze (id, frozen, reason, actor, changed_at) VALUES
	(true, false, NULL, NULL, now());

INSERT INTO ledger.reconciliation_controls (id, builtin, builtin_key, template, check_kind, state, explanation, labels, schedule, severity, period, tolerance, margin, account_set, threshold, version, defined_by, defined_reason, created_at, updated_at, resumed_at) VALUES
	('11111111-1111-4111-8111-111111111111', true, 'replay', 'ledger_invariant', 'replay', 'active', 'Built-in replay of cached balances. It cannot be removed.', '[]', '{"minute": 0, "cadence": "hourly"}', 'critical', 'hour', '{"byAsset": {}, "default": "0"}', '0', '{"mode": "all"}', NULL, 1, 'reconciliation', 'built-in ledger invariant', now(), now(), NULL),
	('22222222-2222-4222-8222-222222222222', true, 'chain', 'ledger_invariant', 'chain', 'active', 'Built-in hash chain. It cannot be removed.', '[]', '{"minute": 0, "cadence": "hourly"}', 'critical', 'hour', '{"byAsset": {}, "default": "0"}', '0', '{"mode": "all"}', NULL, 1, 'reconciliation', 'built-in ledger invariant', now(), now(), NULL),
	('33333333-3333-4333-8333-333333333333', true, 'netting', 'ledger_invariant', 'netting', 'active', 'Built-in per-asset netting. It cannot be removed.', '[]', '{"minute": 0, "cadence": "hourly"}', 'critical', 'hour', '{"byAsset": {}, "default": "0"}', '0', '{"mode": "all"}', NULL, 1, 'reconciliation', 'built-in ledger invariant', now(), now(), NULL);

ALTER TABLE ONLY ledger.account_metadata_changes
    ADD CONSTRAINT account_metadata_changes_pkey PRIMARY KEY (seq);

ALTER TABLE ONLY ledger.account_metadata_changes
    ADD CONSTRAINT account_metadata_changes_revision_uq UNIQUE (account_id, key, revision);

ALTER TABLE ONLY ledger.account_metadata_changes
    ADD CONSTRAINT account_metadata_changes_approval_uq UNIQUE (approval_id);

ALTER TABLE ONLY ledger.account_metadata
    ADD CONSTRAINT account_metadata_pk PRIMARY KEY (account_id, key);

ALTER TABLE ONLY ledger.accounts
    ADD CONSTRAINT accounts_pkey PRIMARY KEY (id);

CREATE INDEX accounts_owner_idx ON ledger.accounts USING btree (owner_type, owner_id);

ALTER TABLE ONLY ledger.asset_edits
    ADD CONSTRAINT asset_edits_pkey PRIMARY KEY (operation_id);

ALTER TABLE ONLY ledger.asset_edits
    ADD CONSTRAINT asset_edits_approval_uq UNIQUE (approval_id);

ALTER TABLE ONLY ledger.asset_edits
    ADD CONSTRAINT asset_edits_asset_revision_uq UNIQUE (asset_id, revision);

ALTER TABLE ONLY ledger.assets
    ADD CONSTRAINT assets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.balance_snapshots
    ADD CONSTRAINT balance_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.chain_tip
    ADD CONSTRAINT chain_tip_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.ledger_entries
    ADD CONSTRAINT ledger_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.ledger_freeze_outbox
    ADD CONSTRAINT ledger_freeze_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.ledger_posted_keys
    ADD CONSTRAINT ledger_posted_keys_pkey PRIMARY KEY (idempotency_key);

ALTER TABLE ONLY ledger.ledger_tx_outbox
    ADD CONSTRAINT ledger_tx_outbox_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.ledger_tx
    ADD CONSTRAINT ledger_tx_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.operator_access_log
    ADD CONSTRAINT operator_access_log_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.posting_freeze
    ADD CONSTRAINT posting_freeze_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.reconcile_runs
    ADD CONSTRAINT reconcile_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.reconciliation_control_audit
    ADD CONSTRAINT reconciliation_control_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.reconciliation_control_runs
    ADD CONSTRAINT reconciliation_control_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger.reconciliation_controls
    ADD CONSTRAINT reconciliation_controls_pkey PRIMARY KEY (id);

CREATE INDEX account_metadata_changes_account_idx ON ledger.account_metadata_changes USING btree (account_id, seq);

CREATE UNIQUE INDEX accounts_identity_purpose_idx ON ledger.accounts USING btree (owner_type, owner_id, asset_id, kind, purpose);

CREATE INDEX accounts_hold_purpose_idx ON ledger.accounts USING btree (owner_id, asset_id, purpose) WHERE (kind = 'hold'::ledger.account_kind);

CREATE INDEX accounts_asset_id_idx ON ledger.accounts USING btree (asset_id);

ALTER TABLE ONLY ledger.accounts
    ADD CONSTRAINT accounts_id_asset_uq UNIQUE (id, asset_id);

CREATE INDEX balance_snapshots_account_idx ON ledger.balance_snapshots USING btree (account_id, as_of);

CREATE INDEX ledger_entries_tx_idx ON ledger.ledger_entries USING btree (tx_id);

CREATE INDEX ledger_entries_account_idx ON ledger.ledger_entries USING btree (account_id, id);

CREATE UNIQUE INDEX ledger_freeze_outbox_switch_idx ON ledger.ledger_freeze_outbox USING btree (switch_seq);

CREATE UNIQUE INDEX ledger_freeze_outbox_key_idx ON ledger.ledger_freeze_outbox USING btree (idempotency_key);

CREATE INDEX ledger_freeze_outbox_unpublished_idx ON ledger.ledger_freeze_outbox USING btree (switch_seq) WHERE (published_at IS NULL);

CREATE UNIQUE INDEX ledger_posted_keys_tx_idx ON ledger.ledger_posted_keys USING btree (tx_id);

CREATE UNIQUE INDEX ledger_tx_idempotency_idx ON ledger.ledger_tx USING btree (idempotency_key);

CREATE INDEX ledger_tx_seq_idx ON ledger.ledger_tx USING btree (seq);

CREATE INDEX ledger_tx_module_idx ON ledger.ledger_tx USING btree (module, posted_at);

CREATE UNIQUE INDEX ledger_tx_outbox_tx_idx ON ledger.ledger_tx_outbox USING btree (tx_id);

CREATE INDEX ledger_tx_outbox_unpublished_idx ON ledger.ledger_tx_outbox USING btree (created_at) WHERE (published_at IS NULL);

CREATE UNIQUE INDEX ledger_tx_one_operator_reversal_idx ON ledger.ledger_tx USING btree (((meta ->> 'reverses'::text))) WHERE ((module = 'ops'::text) AND (reason = 'operator.reversal'::text));

CREATE INDEX operator_access_log_target_idx ON ledger.operator_access_log USING btree (target_owner_type, target_owner_id, accessed_at);

CREATE INDEX reconcile_runs_ok_idx ON ledger.reconcile_runs USING btree (through_seq DESC NULLS LAST, id DESC NULLS LAST) WHERE (outcome = 'ok'::text);

CREATE INDEX reconciliation_control_audit_control_idx ON ledger.reconciliation_control_audit USING btree (control_id, recorded_at);

CREATE UNIQUE INDEX reconciliation_control_runs_operation_uq ON ledger.reconciliation_control_runs USING btree (operation_id) WHERE (operation_id IS NOT NULL);

CREATE INDEX reconciliation_control_runs_control_idx ON ledger.reconciliation_control_runs USING btree (control_id, period_start);

CREATE INDEX reconciliation_control_runs_finished_idx ON ledger.reconciliation_control_runs USING btree (finished_at, id) WHERE (finished_at IS NOT NULL);

CREATE UNIQUE INDEX reconciliation_controls_builtin_key_uq ON ledger.reconciliation_controls USING btree (builtin_key) WHERE (builtin_key IS NOT NULL);

CREATE TRIGGER account_metadata_changes_append_only BEFORE DELETE OR UPDATE ON ledger.account_metadata_changes FOR EACH ROW EXECUTE FUNCTION ledger.account_metadata_changes_append_only();

CREATE TRIGGER account_metadata_changes_no_truncate BEFORE TRUNCATE ON ledger.account_metadata_changes FOR EACH STATEMENT EXECUTE FUNCTION ledger.account_metadata_changes_append_only();

CREATE TRIGGER asset_edits_append_only BEFORE DELETE OR UPDATE ON ledger.asset_edits FOR EACH ROW EXECUTE FUNCTION ledger.asset_edits_append_only();

CREATE TRIGGER asset_edits_no_truncate BEFORE TRUNCATE ON ledger.asset_edits FOR EACH STATEMENT EXECUTE FUNCTION ledger.asset_edits_append_only();

CREATE TRIGGER ledger_entries_immutable BEFORE DELETE OR UPDATE ON ledger.ledger_entries FOR EACH ROW EXECUTE FUNCTION ledger.ledger_journal_immutable();

CREATE TRIGGER ledger_entries_no_truncate BEFORE TRUNCATE ON ledger.ledger_entries FOR EACH STATEMENT EXECUTE FUNCTION ledger.ledger_journal_no_truncate();

CREATE CONSTRAINT TRIGGER ledger_entries_tx_must_balance AFTER INSERT ON ledger.ledger_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION ledger.ledger_tx_must_balance();

CREATE TRIGGER ledger_posted_keys_immutable BEFORE DELETE OR UPDATE ON ledger.ledger_posted_keys FOR EACH ROW EXECUTE FUNCTION ledger.ledger_posted_keys_immutable();

CREATE TRIGGER ledger_tx_immutable BEFORE DELETE OR UPDATE ON ledger.ledger_tx FOR EACH ROW EXECUTE FUNCTION ledger.ledger_journal_immutable();

CREATE TRIGGER ledger_tx_key_immutable BEFORE UPDATE ON ledger.ledger_tx FOR EACH ROW EXECUTE FUNCTION ledger.ledger_tx_key_immutable();

CREATE TRIGGER ledger_tx_no_truncate BEFORE TRUNCATE ON ledger.ledger_tx FOR EACH STATEMENT EXECUTE FUNCTION ledger.ledger_journal_no_truncate();

CREATE TRIGGER operator_access_log_append_only BEFORE DELETE OR UPDATE ON ledger.operator_access_log FOR EACH ROW EXECUTE FUNCTION ledger.operator_access_log_append_only();

CREATE TRIGGER operator_access_log_no_truncate BEFORE TRUNCATE ON ledger.operator_access_log FOR EACH STATEMENT EXECUTE FUNCTION ledger.operator_access_log_append_only();

CREATE TRIGGER reconciliation_control_audit_append_only BEFORE DELETE OR UPDATE ON ledger.reconciliation_control_audit FOR EACH ROW EXECUTE FUNCTION ledger.reconciliation_control_audit_append_only();

CREATE TRIGGER reconciliation_control_audit_no_truncate BEFORE TRUNCATE ON ledger.reconciliation_control_audit FOR EACH STATEMENT EXECUTE FUNCTION ledger.reconciliation_control_audit_append_only();

CREATE TRIGGER reconciliation_control_runs_no_delete BEFORE DELETE ON ledger.reconciliation_control_runs FOR EACH ROW EXECUTE FUNCTION ledger.reconciliation_control_runs_no_delete();

CREATE TRIGGER reconciliation_control_runs_no_truncate BEFORE TRUNCATE ON ledger.reconciliation_control_runs FOR EACH STATEMENT EXECUTE FUNCTION ledger.reconciliation_control_runs_no_delete();

CREATE TRIGGER reconciliation_controls_no_delete BEFORE DELETE OR UPDATE ON ledger.reconciliation_controls FOR EACH ROW EXECUTE FUNCTION ledger.reconciliation_controls_no_delete();

CREATE TRIGGER reconciliation_controls_no_truncate BEFORE TRUNCATE ON ledger.reconciliation_controls FOR EACH STATEMENT EXECUTE FUNCTION ledger.reconciliation_controls_no_delete();

ALTER TABLE ONLY ledger.ledger_entries
    ADD CONSTRAINT ledger_entries_tx_id_fkey FOREIGN KEY (tx_id) REFERENCES ledger.ledger_tx(id);

ALTER TABLE ONLY ledger.ledger_entries
    ADD CONSTRAINT ledger_entries_account_id_fkey FOREIGN KEY (account_id) REFERENCES ledger.accounts(id);

ALTER TABLE ONLY ledger.balance_snapshots
    ADD CONSTRAINT balance_snapshots_account_id_fkey FOREIGN KEY (account_id) REFERENCES ledger.accounts(id);

ALTER TABLE ONLY ledger.accounts
    ADD CONSTRAINT accounts_asset_id_fk FOREIGN KEY (asset_id) REFERENCES ledger.assets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY ledger.ledger_entries
    ADD CONSTRAINT ledger_entries_asset_id_fk FOREIGN KEY (asset_id) REFERENCES ledger.assets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY ledger.ledger_entries
    ADD CONSTRAINT ledger_entries_account_asset_fk FOREIGN KEY (account_id, asset_id) REFERENCES ledger.accounts(id, asset_id) ON UPDATE RESTRICT ON DELETE RESTRICT;

ALTER TABLE ONLY ledger.ledger_tx_outbox
    ADD CONSTRAINT ledger_tx_outbox_tx_id_fkey FOREIGN KEY (tx_id) REFERENCES ledger.ledger_tx(id);

ALTER TABLE ONLY ledger.ledger_posted_keys
    ADD CONSTRAINT ledger_posted_keys_tx_id_fkey FOREIGN KEY (tx_id) REFERENCES ledger.ledger_tx(id);

ALTER TABLE ONLY ledger.asset_edits
    ADD CONSTRAINT asset_edits_asset_id_fk FOREIGN KEY (asset_id) REFERENCES ledger.assets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY ledger.reconciliation_control_audit
    ADD CONSTRAINT reconciliation_control_audit_control_id_fkey FOREIGN KEY (control_id) REFERENCES ledger.reconciliation_controls(id);

ALTER TABLE ONLY ledger.reconciliation_control_runs
    ADD CONSTRAINT reconciliation_control_runs_control_id_fkey FOREIGN KEY (control_id) REFERENCES ledger.reconciliation_controls(id);

ALTER TABLE ONLY ledger.account_metadata
    ADD CONSTRAINT account_metadata_account_fk FOREIGN KEY (account_id) REFERENCES ledger.accounts(id) ON DELETE RESTRICT;

ALTER TABLE ONLY ledger.account_metadata_changes
    ADD CONSTRAINT account_metadata_changes_account_fk FOREIGN KEY (account_id) REFERENCES ledger.accounts(id) ON DELETE RESTRICT;
