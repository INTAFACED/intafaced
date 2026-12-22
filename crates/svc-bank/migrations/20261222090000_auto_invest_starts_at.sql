-- svc-bank: the whole database as of 136 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE bank.auto_invest_kind AS ENUM (
    'threshold_sweep',
    'dca',
    'card_roundup'
);

CREATE TYPE bank.auto_invest_rule_status AS ENUM (
    'active',
    'paused',
    'cancelled'
);

CREATE TYPE bank.auto_invest_run_status AS ENUM (
    'pending',
    'settled',
    'rejected',
    'skipped'
);

CREATE TYPE bank.business_approval_status AS ENUM (
    'pending',
    'approved',
    'rejected',
    'cancelled'
);

CREATE TYPE bank.business_member_role AS ENUM (
    'admin',
    'maker',
    'checker',
    'signer',
    'editor',
    'viewer',
    'security_auditor',
    'non_signing_admin'
);

CREATE TYPE bank.card_decision AS ENUM (
    'approved',
    'declined'
);

CREATE TYPE bank.card_settlement_kind AS ENUM (
    'capture',
    'reversal'
);

CREATE TYPE bank.card_status AS ENUM (
    'active',
    'frozen',
    'closed'
);

CREATE TYPE bank.collateral_direction AS ENUM (
    'lock',
    'release'
);

CREATE TYPE bank.execution_status AS ENUM (
    'pending',
    'settled',
    'rejected',
    'skipped'
);

CREATE TYPE bank.loan_event_status AS ENUM (
    'pending',
    'settled',
    'rejected'
);

CREATE TYPE bank.loan_status AS ENUM (
    'pending',
    'active',
    'margin_call',
    'liquidating',
    'repaid',
    'liquidated'
);

CREATE TYPE bank.pool_kind AS ENUM (
    'flexible',
    'fixed'
);

CREATE TYPE bank.pool_status AS ENUM (
    'open',
    'closed'
);

CREATE TYPE bank.position_status AS ENUM (
    'pending',
    'active',
    'closed'
);

CREATE TYPE bank.ramp_direction AS ENUM (
    'onramp',
    'offramp'
);

CREATE TYPE bank.ramp_kind AS ENUM (
    'crypto',
    'fiat'
);

CREATE TYPE bank.schedule_status AS ENUM (
    'active',
    'paused',
    'cancelled',
    'completed'
);

CREATE TYPE bank.space_kind AS ENUM (
    'primary',
    'named'
);

CREATE TYPE bank.transfer_cadence AS ENUM (
    'daily',
    'weekly',
    'monthly',
    'once'
);

CREATE FUNCTION bank.business_approvals_over_threshold_checker() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  threshold numeric;
BEGIN
  IF NEW."status" = 'approved'
     AND (
       NEW."checker_user_id" IS NULL
       OR btrim(NEW."checker_user_id", E' \t\n\r\f' || chr(11) || chr(160)) = ''
     ) THEN
    SELECT "spend_threshold" INTO threshold
      FROM "bank"."business_accounts"
     WHERE "id" = NEW."account_id";
    IF threshold IS NULL OR NEW."amount" >= threshold THEN
      RAISE EXCEPTION 'business approval % is at or above the spend threshold and needs a checker who is not the maker', NEW."id"
        USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION bank.card_dispute_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'bank.card_dispute_events is append-only';
END;
$$;

CREATE FUNCTION bank.card_programme_audit_written_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'bank.card_programme_audit is written once and never edited or removed';
END;
$$;

CREATE FUNCTION bank.destination_fraud_list_history_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'bank.destination_fraud_list_history is append-only';
END;
$$;

CREATE FUNCTION bank.earn_pool_status_changes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'earn_pool_status_changes row (%, %) is append-only: an approved status change stays recorded', OLD."pool_id", OLD."revision"
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION bank.earn_rate_changes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'earn_rate_changes row % is append-only: record a new change instead', OLD."id"
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION bank.earn_renewals_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'earn_renewals row (%, %) is append-only: a renewal that happened stays recorded', OLD."position_id", OLD."term"
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION bank.loan_interest_rows_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% row % is append-only: write a correction instead', TG_TABLE_NAME, OLD."id"
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION bank.loan_product_rate_changes_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'loan_product_rate_changes row % is append-only: an approved rate change stays recorded', OLD."id"
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION bank.loans_opening_collateral_write_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."opening_collateral" IS DISTINCT FROM OLD."opening_collateral" THEN
    RAISE EXCEPTION 'loan % opening_collateral is pledged at insert and cannot be rewritten', OLD."id"
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TABLE bank.activity_disputes (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    activity_id text NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT activity_disputes_reason_len CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT activity_disputes_status CHECK ((status = 'open'::text))
);

CREATE TABLE bank.activity_note_commands (
    command_id text NOT NULL,
    user_id uuid NOT NULL,
    activity_id text NOT NULL,
    text text,
    updated_at timestamp with time zone NOT NULL,
    report_description text,
    CONSTRAINT activity_note_commands_has_content CHECK (((text IS NOT NULL) OR (report_description IS NOT NULL))),
    CONSTRAINT activity_note_commands_id_len CHECK (((char_length(command_id) >= 8) AND (char_length(command_id) <= 64)))
);

CREATE TABLE bank.activity_notes (
    user_id uuid NOT NULL,
    activity_id text NOT NULL,
    text text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    report_description text,
    CONSTRAINT activity_notes_has_content CHECK (((text IS NOT NULL) OR (report_description IS NOT NULL))),
    CONSTRAINT activity_notes_report_description_len CHECK (((report_description IS NULL) OR ((char_length(report_description) >= 1) AND (char_length(report_description) <= 500)))),
    CONSTRAINT activity_notes_text_len CHECK (((char_length(text) >= 1) AND (char_length(text) <= 500)))
);

CREATE TABLE bank.activity_saved_filters (
    user_id uuid NOT NULL,
    name text NOT NULL,
    filter jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT activity_saved_filters_name_len CHECK (((char_length(name) >= 1) AND (char_length(name) <= 60)))
);

CREATE TABLE bank.add_money_requests (
    id uuid NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    method text NOT NULL,
    country text NOT NULL,
    rail text NOT NULL,
    status text NOT NULL,
    refusal_code text,
    quote_id uuid,
    onramp_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    opened_at timestamp with time zone,
    pending_at timestamp with time zone,
    credited_at timestamp with time zone,
    credited_amount numeric(38,18),
    ledger_tx_id text,
    partner_pay_in_ref text,
    returned_at timestamp with time zone,
    return_ref text,
    wallet_address text,
    delivered_at timestamp with time zone,
    delivery_tx text,
    wallet_signature text,
    CONSTRAINT add_money_requests_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT add_money_requests_country_ck CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT add_money_requests_method_ck CHECK ((method = ANY (ARRAY['card'::text, 'bank_transfer'::text, 'pay_by_bank'::text, 'wallet_pay'::text]))),
    CONSTRAINT add_money_requests_rail_ck CHECK ((rail = ANY (ARRAY['rail.bank'::text, 'rail.card'::text]))),
    CONSTRAINT add_money_requests_status_ck CHECK ((((status = 'opening'::text) AND (refusal_code IS NULL) AND (onramp_id IS NULL) AND (quote_id IS NOT NULL)) OR ((status = 'refused'::text) AND (refusal_code IS NOT NULL) AND (onramp_id IS NULL)) OR ((status = ANY (ARRAY['opened'::text, 'pending'::text, 'credited'::text, 'returned'::text, 'delivered'::text])) AND (refusal_code IS NULL) AND (onramp_id IS NOT NULL) AND (quote_id IS NOT NULL)))),
    CONSTRAINT add_money_requests_steps_ck CHECK ((((status <> 'pending'::text) OR (pending_at IS NOT NULL)) AND (((status = ANY (ARRAY['credited'::text, 'returned'::text])) AND (credited_at IS NOT NULL) AND (credited_amount > (0)::numeric) AND ((ledger_tx_id IS NOT NULL) <> (partner_pay_in_ref IS NOT NULL))) OR ((status <> ALL (ARRAY['credited'::text, 'returned'::text])) AND (credited_at IS NULL) AND (ledger_tx_id IS NULL) AND (credited_amount IS NULL) AND (partner_pay_in_ref IS NULL))) AND ((status = 'returned'::text) = ((returned_at IS NOT NULL) AND (return_ref IS NOT NULL))) AND ((status = 'returned'::text) OR ((returned_at IS NULL) AND (return_ref IS NULL))))),
    CONSTRAINT add_money_requests_wallet_ck CHECK ((((wallet_address IS NULL) OR (wallet_address ~ '^0x[0-9a-f]{40}$'::text)) AND ((wallet_address IS NULL) = (wallet_signature IS NULL)) AND ((wallet_signature IS NULL) OR (wallet_signature ~ '^0x[0-9a-f]{130}$'::text)) AND ((delivery_tx IS NULL) OR (delivery_tx ~ '^0x[0-9a-f]{64}$'::text)) AND ((status = 'delivered'::text) = ((delivered_at IS NOT NULL) AND (delivery_tx IS NOT NULL))) AND ((status = 'delivered'::text) OR ((delivered_at IS NULL) AND (delivery_tx IS NULL))) AND ((status <> 'delivered'::text) OR (wallet_address IS NOT NULL)) AND ((status <> ALL (ARRAY['credited'::text, 'returned'::text])) OR (wallet_address IS NULL))))
);

COMMENT ON COLUMN bank.add_money_requests.amount IS 'money: the amount the customer asked to add on one request; kept refused or opened, never credited from here';

COMMENT ON COLUMN bank.add_money_requests.credited_amount IS 'money: a RECORD of what one paid request credited (the quote''s receive amount); written once with its ledger tx id';

CREATE TABLE bank.api_move_quotes (
    quote_id text NOT NULL,
    user_id text NOT NULL,
    from_space_id uuid NOT NULL,
    to_space_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    fee numeric(38,18),
    receives numeric(38,18),
    label text NOT NULL,
    quoted_at timestamp with time zone NOT NULL,
    valid_until timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT api_move_quotes_amount_ck CHECK ((amount > (0)::numeric))
);

COMMENT ON COLUMN bank.api_move_quotes.amount IS 'money: the partner''s QUOTE: what one move between the person''s own accounts would move; written once';

COMMENT ON COLUMN bank.api_move_quotes.fee IS 'money: the partner''s QUOTE of what it takes for that move; null when it does not say; written once';

COMMENT ON COLUMN bank.api_move_quotes.receives IS 'money: the partner''s QUOTE of what arrives; null when the fee is not known; written once';

CREATE TABLE bank.api_moves (
    user_id text NOT NULL,
    dedupe_id text NOT NULL,
    quote_id text NOT NULL,
    partner_key text NOT NULL,
    state text NOT NULL,
    partner_move_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    CONSTRAINT api_moves_completed_ck CHECK (((state = 'completed'::text) = (partner_move_id IS NOT NULL))),
    CONSTRAINT api_moves_state_ck CHECK ((state = ANY (ARRAY['pending'::text, 'completed'::text])))
);

CREATE TABLE bank.api_payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    idempotency_key text NOT NULL,
    partner_key text NOT NULL,
    from_space_id uuid NOT NULL,
    asset_id text NOT NULL,
    method text NOT NULL,
    recipient jsonb NOT NULL,
    amount numeric(38,18) NOT NULL,
    state text NOT NULL,
    refusal_code text,
    partner_payment_id text,
    version integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT api_payments_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT api_payments_method_ck CHECK ((method = ANY (ARRAY['instant'::text, 'ach'::text]))),
    CONSTRAINT api_payments_refused_ck CHECK (((state = 'refused'::text) = (refusal_code IS NOT NULL))),
    CONSTRAINT api_payments_state_ck CHECK ((state = ANY (ARRAY['asked'::text, 'refused'::text, 'pending'::text, 'completed'::text, 'cancelled'::text, 'reversed'::text])))
);

COMMENT ON COLUMN bank.api_payments.amount IS 'money: the INSTRUCTION of one payment out through the API; the partner holds and moves the money, nothing posts here';

CREATE TABLE bank.api_transfer_events (
    event_id text NOT NULL,
    user_id text NOT NULL,
    payment_id uuid NOT NULL,
    version integer NOT NULL,
    previous_state text,
    current_state text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.api_webhook_deliveries (
    event_id text NOT NULL,
    endpoint_id uuid NOT NULL,
    user_id text NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_status integer,
    last_error text,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    lease_until timestamp with time zone,
    delivered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT api_webhook_deliveries_state_ck CHECK ((state = ANY (ARRAY['pending'::text, 'delivered'::text, 'failed'::text])))
);

CREATE TABLE bank.api_webhook_endpoints (
    id uuid NOT NULL,
    user_id text NOT NULL,
    url text NOT NULL,
    secret text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    disabled_at timestamp with time zone
);

CREATE TABLE bank.asset_pause_history (
    asset_id text NOT NULL,
    revision integer NOT NULL,
    change_key text NOT NULL,
    borrow_paused boolean NOT NULL,
    supply_paused boolean NOT NULL,
    reason text NOT NULL,
    approved_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT asset_pause_history_revision_ck CHECK ((revision >= 1))
);

CREATE TABLE bank.asset_pauses (
    asset_id text NOT NULL,
    borrow_paused boolean NOT NULL,
    supply_paused boolean NOT NULL,
    revision integer NOT NULL,
    reason text NOT NULL,
    approved_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT asset_pauses_revision_ck CHECK ((revision >= 1))
);

CREATE TABLE bank.auto_invest_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    kind bank.auto_invest_kind NOT NULL,
    asset_id text NOT NULL,
    threshold numeric(38,18),
    target_pool_id uuid,
    buy_asset_id text,
    amount numeric(38,18),
    cadence bank.transfer_cadence,
    next_run_at timestamp with time zone,
    status bank.auto_invest_rule_status DEFAULT 'active'::bank.auto_invest_rule_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    target_space_id uuid,
    starts_at timestamp with time zone,
    CONSTRAINT auto_invest_rules_kind_shape CHECK ((((kind = 'threshold_sweep'::bank.auto_invest_kind) AND (threshold IS NOT NULL) AND (threshold > (0)::numeric) AND (target_pool_id IS NOT NULL) AND (target_space_id IS NULL) AND (buy_asset_id IS NULL) AND (amount IS NULL) AND (cadence IS NULL) AND (next_run_at IS NULL)) OR ((kind = 'dca'::bank.auto_invest_kind) AND (amount IS NOT NULL) AND (amount > (0)::numeric) AND (buy_asset_id IS NOT NULL) AND (cadence IS NOT NULL) AND (next_run_at IS NOT NULL) AND (threshold IS NULL) AND (target_pool_id IS NULL) AND (target_space_id IS NULL)) OR ((kind = 'card_roundup'::bank.auto_invest_kind) AND (amount IS NOT NULL) AND (amount > (0)::numeric) AND ((target_pool_id IS NULL) <> (target_space_id IS NULL)) AND (threshold IS NULL) AND (buy_asset_id IS NULL) AND (cadence IS NULL) AND (next_run_at IS NULL)))),
    CONSTRAINT auto_invest_rules_not_once_ck CHECK (((cadence IS NULL) OR (cadence <> 'once'::bank.transfer_cadence)))
);

COMMENT ON COLUMN bank.auto_invest_rules.threshold IS 'money: a POLICY keep-amount for a threshold sweep; instruction, not a holding';

COMMENT ON COLUMN bank.auto_invest_rules.amount IS 'money: a POLICY spend for a DCA schedule, or round-up granularity; instruction, not a holding';

CREATE TABLE bank.auto_invest_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    rule_id uuid NOT NULL,
    client_run_id text NOT NULL,
    status bank.auto_invest_run_status DEFAULT 'pending'::bank.auto_invest_run_status NOT NULL,
    amount numeric(38,18),
    ledger_tx_id text,
    position_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    partner_move_id text,
    CONSTRAINT auto_invest_runs_amount_positive CHECK (((amount IS NULL) OR (amount > (0)::numeric))),
    CONSTRAINT auto_invest_runs_one_movement_ck CHECK (((ledger_tx_id IS NULL) OR (partner_move_id IS NULL))),
    CONSTRAINT auto_invest_runs_rejected_omits_partner_move_ck CHECK (((status <> 'rejected'::bank.auto_invest_run_status) OR (partner_move_id IS NULL)))
);

COMMENT ON COLUMN bank.auto_invest_runs.amount IS 'money: a RECORD of one run (settled or rejected); written once';

CREATE TABLE bank.bill_payments (
    id uuid NOT NULL,
    user_id text NOT NULL,
    idempotency_key text NOT NULL,
    biller_id text NOT NULL,
    reference text NOT NULL,
    amount text NOT NULL,
    asset_id text NOT NULL,
    from_space_id uuid NOT NULL,
    status text NOT NULL,
    failure_code text,
    failure_blocker text,
    provider_ref text,
    ledger_tx_id text,
    recurring_id uuid,
    occurrence integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    submit_attempted_at timestamp with time zone,
    submit_refused_at timestamp with time zone,
    CONSTRAINT bill_payments_amount_ck CHECK ((amount ~ '^[0-9]+(\.[0-9]{1,18})?$'::text)),
    CONSTRAINT bill_payments_failed_ck CHECK ((((status = 'failed'::text) AND (failure_code IS NOT NULL) AND (ledger_tx_id IS NULL)) OR ((status <> 'failed'::text) AND (failure_code IS NULL)))),
    CONSTRAINT bill_payments_status_ck CHECK ((status = ANY (ARRAY['submitted'::text, 'accepted'::text, 'paid'::text, 'failed'::text, 'returned'::text]))),
    CONSTRAINT bill_payments_submit_refused_ck CHECK (((submit_refused_at IS NULL) OR (submit_attempted_at IS NOT NULL)))
);

CREATE TABLE bank.bill_recurring (
    id uuid NOT NULL,
    user_id text NOT NULL,
    idempotency_key text NOT NULL,
    biller_id text NOT NULL,
    reference text NOT NULL,
    amount text NOT NULL,
    asset_id text NOT NULL,
    from_space_id uuid NOT NULL,
    cadence text NOT NULL,
    status text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    next_run_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bill_recurring_amount_ck CHECK ((amount ~ '^[0-9]+(\.[0-9]{1,18})?$'::text)),
    CONSTRAINT bill_recurring_cadence_ck CHECK ((cadence = ANY (ARRAY['weekly'::text, 'monthly'::text]))),
    CONSTRAINT bill_recurring_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'cancelled'::text, 'completed'::text])))
);

CREATE TABLE bank.bill_recurring_firings (
    schedule_id uuid NOT NULL,
    occurrence integer NOT NULL,
    payment_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bill_recurring_firings_occurrence_ck CHECK ((occurrence >= 0))
);

CREATE TABLE bank.bill_split_parts (
    split_id uuid NOT NULL,
    "position" integer NOT NULL,
    user_id text NOT NULL,
    handle text,
    amount numeric(38,18) NOT NULL,
    request_id uuid,
    refusal_code text,
    CONSTRAINT bill_split_parts_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT bill_split_parts_position_ck CHECK (("position" >= 0))
);

COMMENT ON COLUMN bank.bill_split_parts.amount IS 'money: a RECORD of one person''s part of a split bill; its payment request carries what is asked';

CREATE TABLE bank.bill_splits (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    payee_user_id text NOT NULL,
    asset_id text NOT NULL,
    total numeric(38,18) NOT NULL,
    mode text NOT NULL,
    note text,
    expires_at timestamp with time zone NOT NULL,
    source_kind text,
    source_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT bill_splits_key_ck CHECK (((length(btrim(idempotency_key)) >= 8) AND (length(btrim(idempotency_key)) <= 64))),
    CONSTRAINT bill_splits_mode_ck CHECK ((mode = ANY (ARRAY['even'::text, 'exact'::text]))),
    CONSTRAINT bill_splits_note_ck CHECK (((note IS NULL) OR (((char_length(note) >= 1) AND (char_length(note) <= 140)) AND (note !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT bill_splits_source_ck CHECK ((((source_kind IS NULL) AND (source_id IS NULL)) OR ((source_kind = ANY (ARRAY['card'::text, 'transfer'::text])) AND ((char_length(source_id) >= 1) AND (char_length(source_id) <= 64))))),
    CONSTRAINT bill_splits_total_ck CHECK ((total > (0)::numeric))
);

COMMENT ON COLUMN bank.bill_splits.total IS 'money: a RECORD of the bill a person split; written once, never posted';

CREATE TABLE bank.bills_pots (
    user_id text NOT NULL,
    asset_id text NOT NULL,
    space_id uuid NOT NULL,
    fallback boolean DEFAULT false NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.budget_alert_notices (
    user_id text NOT NULL,
    asset_id text NOT NULL,
    category text NOT NULL,
    period text NOT NULL,
    shown_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT budget_alert_notices_period_ck CHECK ((period ~ '^[0-9]{4}-[0-9]{2}$'::text))
);

CREATE TABLE bank.budgets (
    user_id text NOT NULL,
    asset_id text NOT NULL,
    category text NOT NULL,
    target numeric(38,18) NOT NULL,
    alert_bps integer NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT budgets_alert_bps_range CHECK (((alert_bps > 0) AND (alert_bps <= 10000))),
    CONSTRAINT budgets_target_positive CHECK ((target > (0)::numeric))
);

COMMENT ON COLUMN bank.budgets.target IS 'money: a POLICY: the monthly target the person chose for one spend category; spend is folded from the partner record or the ledger';

CREATE TABLE bank.business_accounting_connections (
    account_id uuid NOT NULL,
    status text NOT NULL,
    needs text NOT NULL,
    requested_by text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    CONSTRAINT business_accounting_connections_attempts_ck CHECK ((attempts >= 1)),
    CONSTRAINT business_accounting_connections_status_ck CHECK ((status = 'switched_off'::text))
);

CREATE TABLE bank.business_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    asset_id text NOT NULL,
    spend_threshold numeric(38,18) NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    owner_user_id text,
    CONSTRAINT business_accounts_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'closed'::text]))),
    CONSTRAINT business_accounts_threshold_positive CHECK ((spend_threshold > (0)::numeric))
);

COMMENT ON COLUMN bank.business_accounts.spend_threshold IS 'money: a POLICY dual-control floor; instruction, not a holding';

CREATE TABLE bank.business_advisors (
    account_id uuid NOT NULL,
    user_id text NOT NULL,
    added_by text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    decided_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT business_advisors_decided_ck CHECK (((status = 'pending'::text) = (decided_by IS NULL))),
    CONSTRAINT business_advisors_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text])))
);

CREATE TABLE bank.business_approvals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    account_id uuid NOT NULL,
    maker_user_id text NOT NULL,
    checker_user_id text,
    from_space_id uuid NOT NULL,
    to_space_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status bank.business_approval_status DEFAULT 'pending'::bank.business_approval_status NOT NULL,
    transfer_id text,
    ledger_tx_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    hold_ledger_tx_id text,
    CONSTRAINT business_approvals_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_approvals_spaces_distinct CHECK ((from_space_id <> to_space_id))
);

COMMENT ON COLUMN bank.business_approvals.amount IS 'money: a RECORD of one proposed/approved transfer; written once';

CREATE TABLE bank.business_bill_approvals (
    bill_id uuid NOT NULL,
    round integer NOT NULL,
    approver_user_id text NOT NULL,
    approved_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.business_bill_limits (
    account_id uuid NOT NULL,
    per_payment numeric(38,18),
    daily numeric(38,18),
    monthly numeric(38,18),
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_bill_limits_positive_ck CHECK ((((per_payment IS NULL) OR (per_payment > (0)::numeric)) AND ((daily IS NULL) OR (daily > (0)::numeric)) AND ((monthly IS NULL) OR (monthly > (0)::numeric))))
);

COMMENT ON COLUMN bank.business_bill_limits.per_payment IS 'money: a POLICY Bill Pay limit the business set; blank refuses every payment';

COMMENT ON COLUMN bank.business_bill_limits.daily IS 'money: a POLICY Bill Pay limit the business set; blank refuses every payment';

COMMENT ON COLUMN bank.business_bill_limits.monthly IS 'money: a POLICY Bill Pay limit the business set; blank refuses every payment';

CREATE TABLE bank.business_bill_payments (
    id uuid NOT NULL,
    bill_id uuid NOT NULL,
    account_id uuid NOT NULL,
    attempt integer NOT NULL,
    made_by text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    scheduled_for date,
    status text NOT NULL,
    partner_key text NOT NULL,
    partner_move_id text,
    partner_reason text,
    partner_reason_text text,
    return_key text NOT NULL,
    return_move_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    answered_at timestamp with time zone,
    CONSTRAINT business_bill_payments_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_bill_payments_key_ck CHECK ((partner_key = ((('bank.business.bill-pay:'::text || (bill_id)::text) || ':'::text) || (attempt)::text))),
    CONSTRAINT business_bill_payments_moved_ck CHECK (((status = ANY (ARRAY['sent'::text, 'returned'::text])) = (partner_move_id IS NOT NULL))),
    CONSTRAINT business_bill_payments_return_key_ck CHECK ((return_key = ('bank.business.bill-return:'::text || (id)::text))),
    CONSTRAINT business_bill_payments_returned_ck CHECK (((status = 'returned'::text) = (return_move_id IS NOT NULL))),
    CONSTRAINT business_bill_payments_status_ck CHECK ((status = ANY (ARRAY['scheduled'::text, 'sending'::text, 'sent'::text, 'cancelled'::text, 'declined'::text, 'returned'::text])))
);

COMMENT ON COLUMN bank.business_bill_payments.amount IS 'money: an INSTRUCTION: one bill payment sent to the partner bank under its key; written once';

CREATE TABLE bank.business_bill_splits (
    payment_id uuid NOT NULL,
    line integer NOT NULL,
    category text NOT NULL,
    amount numeric(38,18) NOT NULL,
    CONSTRAINT business_bill_splits_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_bill_splits_category_ck CHECK (((char_length(category) >= 1) AND (char_length(category) <= 64)))
);

COMMENT ON COLUMN bank.business_bill_splits.amount IS 'money: a RECORD: one category line beside the partner’s one payment; written once with it';

CREATE TABLE bank.business_bill_vendors (
    account_id uuid NOT NULL,
    name text NOT NULL,
    cap numeric(38,18) NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_bill_vendors_cap_ck CHECK ((cap > (0)::numeric)),
    CONSTRAINT business_bill_vendors_name_ck CHECK (((char_length(name) >= 1) AND (char_length(name) <= 128)))
);

COMMENT ON COLUMN bank.business_bill_vendors.cap IS 'money: a POLICY: the most a pre-approved vendor’s bill may be and still skip approvers';

CREATE TABLE bank.business_bills (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    created_by text NOT NULL,
    file_name text NOT NULL,
    content_type text NOT NULL,
    file_sha256 text NOT NULL,
    file_size integer NOT NULL,
    file bytea NOT NULL,
    extracted jsonb,
    vendor text,
    reference text,
    amount numeric(38,18),
    due_date date,
    status text DEFAULT 'inbox'::text NOT NULL,
    round integer DEFAULT 1 NOT NULL,
    approvals_needed integer DEFAULT 0 NOT NULL,
    rule_id uuid,
    preapproved boolean DEFAULT false NOT NULL,
    submitted_by text,
    submitted_at timestamp with time zone,
    duplicate_of uuid,
    duplicate_cleared_by text,
    duplicate_cleared_at timestamp with time zone,
    back_reason text,
    back_reason_text text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_bills_amount_ck CHECK (((amount IS NULL) OR (amount > (0)::numeric))),
    CONSTRAINT business_bills_cleared_ck CHECK (((duplicate_cleared_by IS NULL) = (duplicate_cleared_at IS NULL))),
    CONSTRAINT business_bills_needed_ck CHECK (((approvals_needed >= 0) AND (approvals_needed <= 5))),
    CONSTRAINT business_bills_not_self_ck CHECK (((duplicate_of IS NULL) OR (duplicate_of <> id))),
    CONSTRAINT business_bills_reference_ck CHECK (((reference IS NULL) OR ((char_length(reference) >= 1) AND (char_length(reference) <= 64)))),
    CONSTRAINT business_bills_sha_ck CHECK ((file_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT business_bills_size_ck CHECK ((((file_size >= 1) AND (file_size <= 1048576)) AND (octet_length(file) = file_size))),
    CONSTRAINT business_bills_status_ck CHECK ((status = ANY (ARRAY['inbox'::text, 'awaiting_approval'::text, 'approved'::text, 'scheduled'::text, 'paying'::text, 'paid'::text]))),
    CONSTRAINT business_bills_vendor_ck CHECK (((vendor IS NULL) OR ((char_length(vendor) >= 1) AND (char_length(vendor) <= 128))))
);

COMMENT ON COLUMN bank.business_bills.amount IS 'money: a RECORD of what one bill says it asks for, reviewed by a person; never a holding';

CREATE TABLE bank.business_bulk_approvals (
    run_id uuid NOT NULL,
    approver_user_id text NOT NULL,
    approved_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.business_bulk_issues (
    run_id uuid NOT NULL,
    line integer NOT NULL,
    code text NOT NULL,
    detail text NOT NULL,
    raw text NOT NULL
);

CREATE TABLE bank.business_bulk_lines (
    run_id uuid NOT NULL,
    line integer NOT NULL,
    name text NOT NULL,
    iban text NOT NULL,
    amount numeric(38,18) NOT NULL,
    reference text,
    CONSTRAINT business_bulk_lines_amount_ck CHECK ((amount > (0)::numeric))
);

COMMENT ON COLUMN bank.business_bulk_lines.amount IS 'money: a RECORD: one recipient line beside the partner’s one instruction; written once at import';

CREATE TABLE bank.business_bulk_runs (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    created_by text NOT NULL,
    file_sha256 text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    approvals_needed integer DEFAULT 0 NOT NULL,
    threshold numeric(38,18),
    confirmed_by text,
    confirmed_at timestamp with time zone,
    partner_key text NOT NULL,
    partner_move_id text,
    partner_payees integer,
    partner_reason text,
    partner_reason_text text,
    sent_at timestamp with time zone,
    answered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_bulk_runs_amount_ck CHECK ((amount >= (0)::numeric)),
    CONSTRAINT business_bulk_runs_key_ck CHECK ((partner_key = ('bank.business.bulk-pay:'::text || (id)::text))),
    CONSTRAINT business_bulk_runs_needed_ck CHECK (((approvals_needed >= 0) AND (approvals_needed <= 5))),
    CONSTRAINT business_bulk_runs_sha_ck CHECK ((file_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT business_bulk_runs_status_ck CHECK ((status = ANY (ARRAY['draft'::text, 'awaiting_approval'::text, 'sending'::text, 'sent'::text, 'declined'::text])))
);

COMMENT ON COLUMN bank.business_bulk_runs.amount IS 'money: an INSTRUCTION: one bulk run sent to the partner bank under its run key; written once at import';

COMMENT ON COLUMN bank.business_bulk_runs.threshold IS 'money: a POLICY: the business’s own threshold as it stood when the run was confirmed';

CREATE TABLE bank.business_card_limit_requests (
    purchase_id uuid NOT NULL,
    card_id uuid NOT NULL,
    account_id uuid NOT NULL,
    member_user_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    decided_by text,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_card_limit_requests_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_card_limit_requests_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'approved'::text, 'declined'::text])))
);

COMMENT ON COLUMN bank.business_card_limit_requests.amount IS 'money: a RECORD of the declined purchase an over-limit request asks the admins about';

CREATE TABLE bank.business_card_purchases (
    id uuid NOT NULL,
    card_id uuid NOT NULL,
    account_id uuid NOT NULL,
    member_user_id text NOT NULL,
    merchant text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text NOT NULL,
    decline_reason text,
    partner_key text NOT NULL,
    partner_move_id text,
    receipt_over numeric(38,18),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    captured_at timestamp with time zone,
    CONSTRAINT business_card_purchases_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_card_purchases_decline_ck CHECK (((status = 'declined'::text) = (decline_reason IS NOT NULL))),
    CONSTRAINT business_card_purchases_key_ck CHECK ((partner_key = ('bank.business.card-capture:'::text || (id)::text))),
    CONSTRAINT business_card_purchases_status_ck CHECK ((status = ANY (ARRAY['declined'::text, 'capturing'::text, 'captured'::text])))
);

COMMENT ON COLUMN bank.business_card_purchases.amount IS 'money: an INSTRUCTION: one card capture sent to the partner bank under its purchase key; a declined one moves nothing';

COMMENT ON COLUMN bank.business_card_purchases.receipt_over IS 'money: a POLICY: the business’s receipt rule as it stood when the purchase was captured';

CREATE TABLE bank.business_cards (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    member_user_id text NOT NULL,
    asset_id text NOT NULL,
    per_purchase_limit numeric(38,18) NOT NULL,
    pan_tail text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    issued_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_cards_limit_ck CHECK ((per_purchase_limit > (0)::numeric)),
    CONSTRAINT business_cards_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'frozen'::text]))),
    CONSTRAINT business_cards_tail_ck CHECK ((pan_tail ~ '^[0-9]{4}$'::text))
);

COMMENT ON COLUMN bank.business_cards.per_purchase_limit IS 'money: a POLICY: the most one purchase on a business card may be; over it the card declines';

CREATE TABLE bank.business_coding_rules (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    payee_contains text NOT NULL,
    category text NOT NULL,
    gl_code text,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_coding_rules_text_ck CHECK ((((length(payee_contains) >= 1) AND (length(payee_contains) <= 80)) AND ((length(category) >= 1) AND (length(category) <= 60))))
);

CREATE TABLE bank.business_contractor_batch_approvals (
    batch_id uuid NOT NULL,
    approver_user_id text NOT NULL,
    approved_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.business_contractor_batch_lines (
    batch_id uuid NOT NULL,
    invoice_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL
);

COMMENT ON COLUMN bank.business_contractor_batch_lines.amount IS 'money: a RECORD: one invoice line beside the batch’s one instruction; written once with it';

CREATE TABLE bank.business_contractor_batches (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    created_by text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text NOT NULL,
    approvals_needed integer DEFAULT 0 NOT NULL,
    rule_id uuid,
    partner_key text NOT NULL,
    partner_move_id text,
    partner_payees integer,
    refusal_code text,
    partner_reason_text text,
    sent_at timestamp with time zone,
    answered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_contractor_batches_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_contractor_batches_key_ck CHECK ((partner_key = ('bank.business.contractor-batch:'::text || (id)::text))),
    CONSTRAINT business_contractor_batches_needed_ck CHECK (((approvals_needed >= 0) AND (approvals_needed <= 5))),
    CONSTRAINT business_contractor_batches_status_ck CHECK ((status = ANY (ARRAY['awaiting_approval'::text, 'sending'::text, 'sent'::text, 'declined'::text, 'refused'::text])))
);

COMMENT ON COLUMN bank.business_contractor_batches.amount IS 'money: an INSTRUCTION: one contractor batch for the partner’s payout rail under its key; written once';

CREATE TABLE bank.business_contractor_invites (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    token_sha256 text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    joined_by text,
    contractor_id uuid,
    used_at timestamp with time zone
);

CREATE TABLE bank.business_contractor_invoices (
    id uuid NOT NULL,
    contractor_id uuid NOT NULL,
    account_id uuid NOT NULL,
    number text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    due_date date,
    status text DEFAULT 'open'::text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_contractor_invoices_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_contractor_invoices_number_ck CHECK (((char_length(number) >= 1) AND (char_length(number) <= 64))),
    CONSTRAINT business_contractor_invoices_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'in_batch'::text, 'paid'::text])))
);

COMMENT ON COLUMN bank.business_contractor_invoices.amount IS 'money: a RECORD of what one contractor invoice asks for; never a holding';

CREATE TABLE bank.business_contractors (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    name text NOT NULL,
    email text,
    iban text,
    wallet_address text,
    onboarded text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_contractors_name_ck CHECK (((char_length(name) >= 1) AND (char_length(name) <= 140))),
    CONSTRAINT business_contractors_onboarded_ck CHECK ((onboarded = ANY (ARRAY['business'::text, 'self'::text]))),
    CONSTRAINT business_contractors_wallet_ck CHECK (((wallet_address IS NULL) OR (wallet_address ~ '^0x[0-9a-f]{40}$'::text)))
);

CREATE TABLE bank.business_control_requests (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL,
    spend_threshold numeric(38,18),
    proposed_by text NOT NULL,
    confirmed_by text,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT business_control_confirm_ck CHECK ((((status = 'pending'::text) AND (confirmed_by IS NULL) AND (decided_at IS NULL)) OR ((status = 'applied'::text) AND (confirmed_by IS NOT NULL) AND (decided_at IS NOT NULL) AND (confirmed_by <> proposed_by)) OR ((status = 'cancelled'::text) AND (confirmed_by IS NOT NULL) AND (decided_at IS NOT NULL)))),
    CONSTRAINT business_control_kind_ck CHECK ((kind = ANY (ARRAY['set_threshold'::text, 'close'::text]))),
    CONSTRAINT business_control_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'applied'::text, 'cancelled'::text]))),
    CONSTRAINT business_control_threshold_ck CHECK ((((kind = 'set_threshold'::text) AND (spend_threshold IS NOT NULL) AND (spend_threshold > (0)::numeric)) OR ((kind = 'close'::text) AND (spend_threshold IS NULL))))
);

COMMENT ON COLUMN bank.business_control_requests.spend_threshold IS 'money: the PROPOSED floor on one dual-control request; written once, applied by copying it onto the account';

CREATE TABLE bank.business_crypto_payroll_members (
    payroll_id uuid NOT NULL,
    contractor_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL,
    CONSTRAINT business_crypto_payroll_members_amount_ck CHECK ((amount > (0)::numeric))
);

COMMENT ON COLUMN bank.business_crypto_payroll_members.amount IS 'money: a POLICY: what one member of a recurring crypto payroll is paid each run';

CREATE TABLE bank.business_crypto_payroll_runs (
    id uuid NOT NULL,
    payroll_id uuid NOT NULL,
    period text NOT NULL,
    run_key text NOT NULL,
    wallet_address text NOT NULL,
    message text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text DEFAULT 'awaiting_signature'::text NOT NULL,
    signature text,
    signed_at timestamp with time zone,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_crypto_payroll_runs_key_ck CHECK ((run_key = ((('bank.business.crypto-payroll:'::text || (payroll_id)::text) || ':'::text) || period))),
    CONSTRAINT business_crypto_payroll_runs_period_ck CHECK ((period ~ '^\d{4}-(0[1-9]|1[0-2])$'::text)),
    CONSTRAINT business_crypto_payroll_runs_status_ck CHECK ((status = ANY (ARRAY['awaiting_signature'::text, 'signed'::text])))
);

COMMENT ON COLUMN bank.business_crypto_payroll_runs.amount IS 'money: a RECORD of what the business’s own wallet signed for one month; INTAFACED holds none of it';

CREATE TABLE bank.business_crypto_payrolls (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    name text NOT NULL,
    asset_id text NOT NULL,
    day_of_month integer NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_crypto_payrolls_day_ck CHECK (((day_of_month >= 1) AND (day_of_month <= 28))),
    CONSTRAINT business_crypto_payrolls_name_ck CHECK (((char_length(name) >= 1) AND (char_length(name) <= 128)))
);

CREATE TABLE bank.business_crypto_payslips (
    run_id uuid NOT NULL,
    contractor_id uuid NOT NULL,
    name text NOT NULL,
    wallet_address text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL
);

COMMENT ON COLUMN bank.business_crypto_payslips.amount IS 'money: a RECORD: one payslip of a run the business’s own wallet signed; never a holding';

CREATE TABLE bank.business_custom_roles (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    name text NOT NULL,
    permissions text[] NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_custom_roles_name_ck CHECK (((char_length(name) >= 1) AND (char_length(name) <= 64))),
    CONSTRAINT business_custom_roles_permissions_ck CHECK (((cardinality(permissions) >= 1) AND (permissions <@ ARRAY['view'::text, 'export'::text, 'propose'::text, 'approve'::text, 'manage_team'::text, 'team_spend'::text])))
);

CREATE TABLE bank.business_departments (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    name text NOT NULL,
    budget numeric(38,18),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_departments_budget_ck CHECK (((budget IS NULL) OR (budget > (0)::numeric))),
    CONSTRAINT business_departments_name_ck CHECK (((char_length(name) >= 1) AND (char_length(name) <= 64)))
);

COMMENT ON COLUMN bank.business_departments.budget IS 'money: a POLICY budget the owner set for one department; never written by a money path';

CREATE TABLE bank.business_expense_policies (
    account_id uuid NOT NULL,
    receipt_over numeric(38,18) NOT NULL,
    set_by text NOT NULL,
    set_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_expense_policies_over_ck CHECK ((receipt_over >= (0)::numeric))
);

COMMENT ON COLUMN bank.business_expense_policies.receipt_over IS 'money: a POLICY the business set: a captured purchase over it needs a receipt';

CREATE TABLE bank.business_invites (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    kind text NOT NULL,
    email text,
    token_hash text NOT NULL,
    role bank.business_member_role,
    custom_role_id uuid,
    invited_by text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_by text,
    replaced_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT business_invites_accepted_ck CHECK (((status = 'accepted'::text) = (accepted_by IS NOT NULL))),
    CONSTRAINT business_invites_kind_ck CHECK ((((kind = 'email'::text) = (email IS NOT NULL)) AND (kind = ANY (ARRAY['email'::text, 'link'::text])))),
    CONSTRAINT business_invites_role_ck CHECK (((role IS NULL) <> (custom_role_id IS NULL))),
    CONSTRAINT business_invites_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'accepted'::text, 'revoked'::text, 'replaced'::text])))
);

CREATE TABLE bank.business_line_codes (
    account_id uuid NOT NULL,
    line_id text NOT NULL,
    category text,
    gl_code text,
    coded_by text NOT NULL,
    rule_id uuid,
    coded_by_user text,
    coded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_line_codes_by_ck CHECK ((((coded_by = 'rule'::text) AND (rule_id IS NOT NULL)) OR ((coded_by = 'person'::text) AND (coded_by_user IS NOT NULL)))),
    CONSTRAINT business_line_codes_some_ck CHECK (((category IS NOT NULL) OR (gl_code IS NOT NULL)))
);

CREATE TABLE bank.business_member_commands (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    actor_user_id text NOT NULL,
    target_user_id text NOT NULL,
    action text NOT NULL,
    role bank.business_member_role,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_member_commands_action_ck CHECK ((action = ANY (ARRAY['remove'::text, 'set_role'::text]))),
    CONSTRAINT business_member_commands_role_ck CHECK ((((action = 'set_role'::text) AND (role IS NOT NULL)) OR ((action = 'remove'::text) AND (role IS NULL))))
);

CREATE TABLE bank.business_members (
    account_id uuid NOT NULL,
    user_id text NOT NULL,
    role bank.business_member_role NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    custom_role_id uuid,
    department_id uuid,
    advisor boolean DEFAULT false NOT NULL
);

CREATE TABLE bank.business_payment_approvals (
    payment_id uuid NOT NULL,
    approver_user_id text NOT NULL,
    approved_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.business_payment_rules (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    over_amount numeric(38,18) NOT NULL,
    payee text,
    payment_type text,
    approvals integer NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_payment_rules_approvals_ck CHECK (((approvals >= 1) AND (approvals <= 5))),
    CONSTRAINT business_payment_rules_over_ck CHECK ((over_amount >= (0)::numeric)),
    CONSTRAINT business_payment_rules_type_ck CHECK (((payment_type IS NULL) OR (payment_type = ANY (ARRAY['domestic'::text, 'international'::text, 'payroll'::text]))))
);

COMMENT ON COLUMN bank.business_payment_rules.over_amount IS 'money: a POLICY threshold above which a payment needs approvals; instruction, not a holding';

CREATE TABLE bank.business_payments (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    maker_user_id text NOT NULL,
    payee text NOT NULL,
    payment_type text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    rule_id uuid,
    approvals_needed integer NOT NULL,
    status text NOT NULL,
    partner_key text NOT NULL,
    partner_move_id text,
    refusal_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT business_payments_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_payments_key_ck CHECK ((partner_key = ('bank.business.payment:'::text || (id)::text))),
    CONSTRAINT business_payments_needed_ck CHECK (((approvals_needed >= 0) AND (approvals_needed <= 5))),
    CONSTRAINT business_payments_payee_ck CHECK (((char_length(payee) >= 1) AND (char_length(payee) <= 128))),
    CONSTRAINT business_payments_sent_ck CHECK (((status = 'sent'::text) = (partner_move_id IS NOT NULL))),
    CONSTRAINT business_payments_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'refused'::text, 'rejected'::text]))),
    CONSTRAINT business_payments_type_ck CHECK ((payment_type = ANY (ARRAY['domestic'::text, 'international'::text, 'payroll'::text])))
);

COMMENT ON COLUMN bank.business_payments.amount IS 'money: an INSTRUCTION: one payment proposed to the partner bank; written once when proposed';

CREATE TABLE bank.business_payroll_lines (
    payroll_id uuid NOT NULL,
    to_space_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL,
    CONSTRAINT business_payroll_lines_amount_positive CHECK ((amount > (0)::numeric))
);

COMMENT ON COLUMN bank.business_payroll_lines.amount IS 'money: a RECORD of one payroll line; written once with the run';

CREATE TABLE bank.business_payroll_runs (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    actor_user_id text NOT NULL,
    from_space_id uuid NOT NULL,
    asset_id text NOT NULL,
    ledger_tx_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_payroll_runs_ledger_tx_id_nonblank CHECK ((ledger_tx_id <> ''::text))
);

CREATE TABLE bank.business_payroll_wallet_offers (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    address text NOT NULL,
    message text NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    used_at timestamp with time zone,
    CONSTRAINT business_payroll_wallet_offers_address_ck CHECK ((address ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE bank.business_payroll_wallets (
    account_id uuid NOT NULL,
    address text NOT NULL,
    offer_id uuid NOT NULL,
    signature text NOT NULL,
    connected_by text NOT NULL,
    connected_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_payroll_wallets_address_ck CHECK ((address ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE bank.business_purchase_receipts (
    purchase_id uuid NOT NULL,
    receipt_id uuid NOT NULL,
    attached_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.business_receipt_reminders (
    purchase_id uuid NOT NULL,
    account_id uuid NOT NULL,
    member_user_id text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    queued_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_receipt_reminders_status_ck CHECK ((status = ANY (ARRAY['queued'::text, 'cleared'::text])))
);

CREATE TABLE bank.business_receipts (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    uploaded_by text NOT NULL,
    file_name text NOT NULL,
    content_type text NOT NULL,
    bytes bytea NOT NULL,
    sha256 text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT business_receipts_sha_ck CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT business_receipts_size_ck CHECK (((octet_length(bytes) >= 1) AND (octet_length(bytes) <= 524288)))
);

CREATE TABLE bank.business_reimbursements (
    id uuid NOT NULL,
    account_id uuid NOT NULL,
    member_user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    description text NOT NULL,
    receipt_id uuid NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    approved_by text,
    partner_key text NOT NULL,
    partner_move_id text,
    member_before numeric(38,18),
    member_after numeric(38,18),
    refusal_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_at timestamp with time zone,
    CONSTRAINT business_reimbursements_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT business_reimbursements_key_ck CHECK ((partner_key = ('bank.business.reimbursement:'::text || (id)::text))),
    CONSTRAINT business_reimbursements_status_ck CHECK ((status = ANY (ARRAY['submitted'::text, 'paying'::text, 'paid'::text, 'declined'::text])))
);

COMMENT ON COLUMN bank.business_reimbursements.amount IS 'money: an INSTRUCTION: one reimbursement sent to the partner bank under its claim key; written once';

COMMENT ON COLUMN bank.business_reimbursements.member_before IS 'money: a RECORD of the member’s balance as the partner reported it just before the move';

COMMENT ON COLUMN bank.business_reimbursements.member_after IS 'money: a RECORD of the member’s balance as the partner reported it just after the move';

CREATE TABLE bank.card_3ds_challenges (
    id uuid NOT NULL,
    card_id uuid NOT NULL,
    user_id text NOT NULL,
    challenge_ref text NOT NULL,
    amount text NOT NULL,
    merchant text,
    merchant_country text,
    merchant_category text,
    state text DEFAULT 'open'::text NOT NULL,
    wrong_codes integer DEFAULT 0 NOT NULL,
    authorization_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT card_3ds_challenges_state_ck CHECK ((state = ANY (ARRAY['open'::text, 'approved'::text, 'locked'::text]))),
    CONSTRAINT card_3ds_challenges_wrong_ck CHECK ((wrong_codes >= 0))
);

CREATE TABLE bank.card_address_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    card_id uuid NOT NULL,
    request_id uuid NOT NULL,
    previous_address jsonb NOT NULL,
    address jsonb NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.card_authorization_traces (
    authorization_id uuid NOT NULL,
    steps jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.card_authorizations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    card_id uuid NOT NULL,
    authorization_ref text NOT NULL,
    amount numeric(38,18) NOT NULL,
    merchant_category text,
    decision bank.card_decision NOT NULL,
    decline_code text,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    hold_ledger_tx_id text,
    decided_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    channel text DEFAULT 'card-present'::text NOT NULL,
    merchant text,
    merchant_country text,
    money_book text DEFAULT 'ledger'::text NOT NULL,
    partner_hold_ref text,
    partner_mode text,
    recurring boolean DEFAULT false NOT NULL,
    pay_from_order text[],
    CONSTRAINT card_authorizations_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT card_authorizations_channel_known CHECK ((channel = ANY (ARRAY['card-present'::text, 'online'::text, 'contactless'::text, 'atm'::text, 'foreign'::text]))),
    CONSTRAINT card_authorizations_decline_moves_nothing CHECK (((decision = 'approved'::bank.card_decision) OR (hold_ledger_tx_id IS NULL))),
    CONSTRAINT card_authorizations_money_book_known CHECK ((money_book = ANY (ARRAY['ledger'::text, 'partner'::text]))),
    CONSTRAINT card_authorizations_one_book CHECK ((((money_book = 'ledger'::text) AND (partner_hold_ref IS NULL) AND (partner_mode IS NULL)) OR ((money_book = 'partner'::text) AND (hold_ledger_tx_id IS NULL)))),
    CONSTRAINT card_authorizations_partner_mode_known CHECK (((partner_mode IS NULL) OR (partner_mode = ANY (ARRAY['partner_holds'::text, 'wallet_pull'::text])))),
    CONSTRAINT card_authorizations_pay_from_order_partner CHECK (((pay_from_order IS NULL) OR ((money_book = 'partner'::text) AND ((cardinality(pay_from_order) >= 1) AND (cardinality(pay_from_order) <= 50))))),
    CONSTRAINT card_authorizations_reason_matches_decision CHECK ((((decision = 'approved'::bank.card_decision) AND (decline_code IS NULL)) OR ((decision = 'declined'::bank.card_decision) AND (decline_code IS NOT NULL)))),
    CONSTRAINT card_authorizations_settled_approved_has_hold_ck CHECK (((status <> 'settled'::bank.loan_event_status) OR (decision <> 'approved'::bank.card_decision) OR ((money_book = 'ledger'::text) AND (hold_ledger_tx_id IS NOT NULL)) OR ((money_book = 'partner'::text) AND (partner_hold_ref IS NOT NULL) AND (partner_mode IS NOT NULL))))
);

COMMENT ON COLUMN bank.card_authorizations.amount IS 'money: a RECORD of one authorisation request, in the funding asset; written once';

CREATE TABLE bank.card_bulk_batches (
    id text NOT NULL,
    rows integer NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_bulk_batches_rows_check CHECK ((rows > 0))
);

CREATE TABLE bank.card_bulk_cards (
    batch_id text NOT NULL,
    row_no integer NOT NULL,
    cardholder_id uuid NOT NULL,
    card_id uuid NOT NULL,
    CONSTRAINT card_bulk_cards_row_no_check CHECK ((row_no > 0))
);

CREATE TABLE bank.card_cardholders (
    id uuid NOT NULL,
    request_key text NOT NULL,
    kind text NOT NULL,
    name text NOT NULL,
    email text,
    country text NOT NULL,
    user_id text,
    beneficial_owners jsonb DEFAULT '[]'::jsonb NOT NULL,
    status text NOT NULL,
    gap text,
    gap_code text,
    screening text NOT NULL,
    screened_at timestamp with time zone NOT NULL,
    test boolean NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_cardholders_kind_check CHECK ((kind = ANY (ARRAY['individual'::text, 'business'::text]))),
    CONSTRAINT card_cardholders_review_names_gap CHECK (((status = 'review'::text) = (gap IS NOT NULL))),
    CONSTRAINT card_cardholders_screening_check CHECK ((screening = ANY (ARRAY['clear'::text, 'listed'::text]))),
    CONSTRAINT card_cardholders_status_check CHECK ((status = ANY (ARRAY['verified'::text, 'review'::text])))
);

CREATE TABLE bank.card_cashback (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    authorization_id uuid NOT NULL,
    rate_bps integer NOT NULL,
    amount numeric(38,18) NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    ledger_tx_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    paid_by text DEFAULT 'ledger'::text NOT NULL,
    spend numeric(38,18),
    tier text,
    announced_at timestamp with time zone,
    CONSTRAINT card_cashback_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT card_cashback_paid_by_ck CHECK ((((paid_by = 'ledger'::text) AND (spend IS NULL) AND (tier IS NULL) AND (announced_at IS NULL)) OR ((paid_by = 'wallet'::text) AND (status = 'pending'::bank.loan_event_status) AND (ledger_tx_id IS NULL) AND (spend IS NOT NULL) AND (spend > (0)::numeric) AND (tier IS NOT NULL)))),
    CONSTRAINT card_cashback_rate_bounded CHECK (((rate_bps > 0) AND (rate_bps <= 10000))),
    CONSTRAINT card_cashback_settled_has_tx_ck CHECK (((status <> 'settled'::bank.loan_event_status) OR (ledger_tx_id IS NOT NULL)))
);

COMMENT ON COLUMN bank.card_cashback.amount IS 'money: a RECORD of one reward; summing the table is the lifetime figure';

COMMENT ON COLUMN bank.card_cashback.spend IS 'money: a RECORD of what one partner-held capture spent, the base its wallet cashback was worked out on; the partner''s money, nothing posts with it';

CREATE TABLE bank.card_commands (
    id uuid NOT NULL,
    card_id uuid NOT NULL,
    kind text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_commands_kind CHECK ((kind = ANY (ARRAY['set_limits'::text, 'set_channels'::text])))
);

CREATE TABLE bank.card_controls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    card_id uuid NOT NULL,
    kind text NOT NULL,
    value text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    lifted_at timestamp with time zone,
    CONSTRAINT card_controls_kind_ck CHECK ((kind = ANY (ARRAY['category'::text, 'merchant'::text, 'country'::text])))
);

CREATE TABLE bank.card_conversions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    authorization_id uuid NOT NULL,
    settlement_asset_id text NOT NULL,
    settlement_amount numeric(38,18) NOT NULL,
    funding_asset_id text NOT NULL,
    funding_amount numeric(38,18) NOT NULL,
    rate numeric(38,18) NOT NULL,
    rate_quality text NOT NULL,
    rate_as_of timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_conversions_assets_differ CHECK (((settlement_asset_id <> funding_asset_id) OR (rate_quality = 'partner'::text))),
    CONSTRAINT card_conversions_funding_ceil CHECK ((((funding_amount * rate) >= settlement_amount) AND ((((funding_amount * ('1000000000000000000'::bigint)::numeric) - (1)::numeric) * rate) < (settlement_amount * ('1000000000000000000'::bigint)::numeric)))),
    CONSTRAINT card_conversions_funding_positive CHECK ((funding_amount > (0)::numeric)),
    CONSTRAINT card_conversions_quality_known CHECK ((rate_quality = ANY (ARRAY['mid'::text, 'index'::text, 'last'::text, 'partner'::text]))),
    CONSTRAINT card_conversions_rate_positive CHECK ((rate > (0)::numeric)),
    CONSTRAINT card_conversions_settlement_positive CHECK ((settlement_amount > (0)::numeric))
);

COMMENT ON COLUMN bank.card_conversions.settlement_amount IS 'money: a RECORD of what the merchant charged, in their currency; written once';

COMMENT ON COLUMN bank.card_conversions.funding_amount IS 'money: a RECORD of what that converted to, and what the hold moved; written once';

COMMENT ON COLUMN bank.card_conversions.rate IS 'money: the RATE one authorisation was quoted at, frozen so a capture cannot re-quote; written once and never revised';

CREATE TABLE bank.card_dispute_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id uuid NOT NULL,
    sequence integer NOT NULL,
    kind text NOT NULL,
    from_state text,
    to_state text NOT NULL,
    actor text NOT NULL,
    detail text,
    after_submission boolean DEFAULT false NOT NULL,
    event_key text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_dispute_events_kind_check CHECK ((kind = ANY (ARRAY['opened'::text, 'evidence'::text, 'representment'::text, 'arbitration'::text, 'provisional_credit'::text, 'closed'::text])))
);

CREATE TABLE bank.card_disputes (
    id uuid NOT NULL,
    case_key text NOT NULL,
    card_id uuid NOT NULL,
    user_id uuid NOT NULL,
    authorization_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    reason text NOT NULL,
    state text NOT NULL,
    test boolean NOT NULL,
    credit_requested_at timestamp with time zone,
    credit_amount numeric(38,18),
    credit_partner_ref text,
    credited_at timestamp with time zone,
    outcome text,
    loss_status text,
    loss_bearer text,
    loss_terms text,
    credit_settlement text,
    credit_settlement_partner_ref text,
    closed_at timestamp with time zone,
    decision_requested_outcome text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    decision_reason text,
    CONSTRAINT card_disputes_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT card_disputes_closed_decided CHECK ((((state = 'closed'::text) = (closed_at IS NOT NULL)) AND ((state <> 'closed'::text) OR ((outcome IS NOT NULL) AND (loss_status IS NOT NULL) AND (outcome = decision_requested_outcome))) AND ((credit_settlement IS NULL) OR ((credit_partner_ref IS NOT NULL) AND (state = 'closed'::text))))),
    CONSTRAINT card_disputes_credit_amount_check CHECK (((credit_amount IS NULL) OR (credit_amount > (0)::numeric))),
    CONSTRAINT card_disputes_credit_answered CHECK ((((credit_partner_ref IS NULL) = (credit_amount IS NULL)) AND ((credit_partner_ref IS NULL) = (credited_at IS NULL)) AND ((credit_partner_ref IS NULL) OR (credit_requested_at IS NOT NULL)))),
    CONSTRAINT card_disputes_credit_settlement_check CHECK ((credit_settlement = ANY (ARRAY['final'::text, 'reversed'::text]))),
    CONSTRAINT card_disputes_decision_requested_outcome_check CHECK ((decision_requested_outcome = ANY (ARRAY['cardholder'::text, 'merchant'::text, 'withdrawn'::text]))),
    CONSTRAINT card_disputes_loss_bearer_check CHECK ((loss_bearer = ANY (ARRAY['partner'::text, 'programme'::text, 'cardholder'::text]))),
    CONSTRAINT card_disputes_loss_shape CHECK ((((loss_status IS NULL) AND (loss_bearer IS NULL) AND (loss_terms IS NULL)) OR ((loss_status = 'not_known'::text) AND (loss_bearer IS NULL) AND (loss_terms IS NULL)) OR ((loss_status = 'reported'::text) AND (loss_bearer IS NOT NULL) AND (loss_terms IS NOT NULL)))),
    CONSTRAINT card_disputes_loss_status_check CHECK ((loss_status = ANY (ARRAY['reported'::text, 'not_known'::text]))),
    CONSTRAINT card_disputes_outcome_check CHECK ((outcome = ANY (ARRAY['cardholder'::text, 'merchant'::text, 'withdrawn'::text]))),
    CONSTRAINT card_disputes_state_check CHECK ((state = ANY (ARRAY['opened'::text, 'representment'::text, 'arbitration'::text, 'closed'::text])))
);

COMMENT ON COLUMN bank.card_disputes.amount IS 'money: a RECORD of what one cardholder disputed on one settled capture; written once, nothing posts with it';

COMMENT ON COLUMN bank.card_disputes.credit_amount IS 'money: a RECORD of the provisional credit the card partner reports it gave its cardholder; the partner''s money, nothing posts with it';

CREATE TABLE bank.card_fraud_reports (
    id uuid NOT NULL,
    card_id uuid NOT NULL,
    user_id text NOT NULL,
    authorization_id uuid NOT NULL,
    state text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_fraud_reports_state_ck CHECK ((state = 'open'::text))
);

CREATE TABLE bank.card_operator_commands (
    client_request_id text NOT NULL,
    card_id uuid NOT NULL,
    target_status text NOT NULL,
    reason text NOT NULL,
    result_status text NOT NULL,
    frozen_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_operator_commands_frozen_by_ck CHECK (((frozen_by IS NULL) OR (frozen_by = 'operator'::text))),
    CONSTRAINT card_operator_commands_reason_ck CHECK ((char_length(reason) >= 10)),
    CONSTRAINT card_operator_commands_result_ck CHECK ((result_status = ANY (ARRAY['frozen'::text, 'active'::text]))),
    CONSTRAINT card_operator_commands_status_ck CHECK ((target_status = ANY (ARRAY['frozen'::text, 'active'::text])))
);

CREATE TABLE bank.card_partner_refunds (
    authorization_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    partner_ref text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT card_partner_refunds_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT card_partner_refunds_settled_has_ref CHECK (((status <> 'settled'::bank.loan_event_status) OR (partner_ref IS NOT NULL)))
);

COMMENT ON COLUMN bank.card_partner_refunds.amount IS 'money: the INSTRUCTION of one merchant refund sent to the card partner (OWNER 226); written once, the money is the partner’s and nothing posts with it';

CREATE TABLE bank.card_pay_from_orders (
    user_id text NOT NULL,
    asset_ids text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_pay_from_orders_asset_ids_check CHECK (((cardinality(asset_ids) >= 1) AND (cardinality(asset_ids) <= 50)))
);

CREATE TABLE bank.card_programme_audit (
    id bigint NOT NULL,
    actor text NOT NULL,
    action text NOT NULL,
    target text NOT NULL,
    before jsonb,
    after jsonb,
    at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE SEQUENCE bank.card_programme_audit_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE bank.card_programme_audit_id_seq OWNED BY bank.card_programme_audit.id;

CREATE TABLE bank.card_programme_funding_requests (
    client_request_id text NOT NULL,
    kind text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    threshold numeric(38,18),
    reason text NOT NULL,
    approved_at timestamp with time zone,
    partner_ref text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_programme_funding_answered_after_approval CHECK (((partner_ref IS NULL) OR (approved_at IS NOT NULL))),
    CONSTRAINT card_programme_funding_requests_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT card_programme_funding_requests_kind_check CHECK ((kind = ANY (ARRAY['fund'::text, 'defund'::text, 'auto_reload'::text]))),
    CONSTRAINT card_programme_funding_requests_threshold_check CHECK (((threshold IS NULL) OR (threshold > (0)::numeric))),
    CONSTRAINT card_programme_funding_threshold_only_reload CHECK (((kind = 'auto_reload'::text) = (threshold IS NOT NULL)))
);

COMMENT ON COLUMN bank.card_programme_funding_requests.amount IS 'money: the INSTRUCTION one programme funding request sent the card partner; written once, nothing posts with it (the partner moves the money)';

COMMENT ON COLUMN bank.card_programme_funding_requests.threshold IS 'money: a POLICY: the auto reload trigger sent to the card partner; no money path writes it';

CREATE TABLE bank.card_programme_rules (
    id uuid NOT NULL,
    rule_key text NOT NULL,
    version integer NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    params jsonb NOT NULL,
    state text NOT NULL,
    shadow_evaluated integer NOT NULL,
    shadow_would_decline integer NOT NULL,
    shadow_at timestamp with time zone NOT NULL,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    promoted_at timestamp with time zone,
    retired_at timestamp with time zone,
    CONSTRAINT card_programme_rules_check CHECK (((shadow_would_decline >= 0) AND (shadow_would_decline <= shadow_evaluated))),
    CONSTRAINT card_programme_rules_kind_check CHECK ((kind = ANY (ARRAY['amount_above'::text, 'merchant_category'::text, 'channel'::text]))),
    CONSTRAINT card_programme_rules_shadow_evaluated_check CHECK ((shadow_evaluated >= 0)),
    CONSTRAINT card_programme_rules_state_check CHECK ((state = ANY (ARRAY['shadow'::text, 'active'::text, 'retired'::text]))),
    CONSTRAINT card_programme_rules_version_check CHECK ((version > 0))
);

CREATE TABLE bank.card_programme_settings (
    key text NOT NULL,
    value jsonb NOT NULL,
    version integer NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_programme_settings_key_check CHECK ((key = ANY (ARRAY['programme'::text, 'product'::text, 'bin'::text, 'fees'::text, 'threeds'::text]))),
    CONSTRAINT card_programme_settings_version_check CHECK ((version > 0))
);

CREATE TABLE bank.card_programme_staff (
    user_id text NOT NULL,
    email text NOT NULL,
    role text NOT NULL,
    assigned_by text NOT NULL,
    assigned_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_programme_staff_role_check CHECK ((role = ANY (ARRAY['manager'::text, 'viewer'::text])))
);

CREATE TABLE bank.card_reassignments (
    id uuid NOT NULL,
    card_id uuid NOT NULL,
    from_user_id text NOT NULL,
    to_cardholder_id uuid NOT NULL,
    actor text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.card_secret_audits (
    id uuid NOT NULL,
    card_id uuid NOT NULL,
    user_id text NOT NULL,
    kind text NOT NULL,
    payload_hash text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_secret_audits_kind CHECK ((kind = ANY (ARRAY['pan_reveal'::text, 'pin_reveal'::text, 'pin_set'::text, 'wallet_provision'::text])))
);

CREATE TABLE bank.card_settlements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    authorization_id uuid NOT NULL,
    sequence integer NOT NULL,
    kind bank.card_settlement_kind NOT NULL,
    amount numeric(38,18) NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    ledger_tx_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    money_book text DEFAULT 'ledger'::text NOT NULL,
    partner_ref text,
    CONSTRAINT card_settlements_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT card_settlements_money_book_known CHECK ((money_book = ANY (ARRAY['ledger'::text, 'partner'::text]))),
    CONSTRAINT card_settlements_one_book CHECK ((((money_book = 'ledger'::text) AND (partner_ref IS NULL)) OR ((money_book = 'partner'::text) AND (ledger_tx_id IS NULL)))),
    CONSTRAINT card_settlements_settled_has_tx_ck CHECK (((status <> 'settled'::bank.loan_event_status) OR ((money_book = 'ledger'::text) AND (ledger_tx_id IS NOT NULL)) OR ((money_book = 'partner'::text) AND (partner_ref IS NOT NULL))))
);

COMMENT ON COLUMN bank.card_settlements.amount IS 'money: a RECORD of one completed capture or reversal; written once with its ledger tx id';

CREATE TABLE bank.card_shipments (
    card_id uuid NOT NULL,
    user_id text NOT NULL,
    state text DEFAULT 'ordered'::text NOT NULL,
    speed text NOT NULL,
    estimate_days integer NOT NULL,
    address jsonb NOT NULL,
    carrier text,
    tracking_ref text,
    ordered_at timestamp with time zone DEFAULT now() NOT NULL,
    produced_at timestamp with time zone,
    shipped_at timestamp with time zone,
    delivered_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_shipments_estimate_days_check CHECK ((estimate_days > 0)),
    CONSTRAINT card_shipments_state_check CHECK ((state = ANY (ARRAY['ordered'::text, 'produced'::text, 'shipped'::text, 'delivered'::text])))
);

CREATE TABLE bank.card_status_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    card_id uuid NOT NULL,
    status text NOT NULL,
    actor text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_status_events_actor_ck CHECK ((actor = ANY (ARRAY['owner'::text, 'holder'::text, 'operator'::text, 'system'::text]))),
    CONSTRAINT card_status_events_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'frozen'::text, 'closed'::text])))
);

CREATE TABLE bank.card_terms_acceptances (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    terms_version text NOT NULL,
    text_hash text NOT NULL,
    accepted_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.card_wallet_tokens (
    id uuid NOT NULL,
    card_id uuid NOT NULL,
    user_id text NOT NULL,
    wallet text NOT NULL,
    state text DEFAULT 'added'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT card_wallet_tokens_state_ck CHECK ((state = 'added'::text)),
    CONSTRAINT card_wallet_tokens_wallet_ck CHECK ((wallet = ANY (ARRAY['apple'::text, 'google'::text])))
);

CREATE TABLE bank.cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    issuer text NOT NULL,
    simulated boolean DEFAULT true NOT NULL,
    issuer_ref text NOT NULL,
    pan_tail text NOT NULL,
    status bank.card_status DEFAULT 'active'::bank.card_status NOT NULL,
    cashback_bps integer DEFAULT 0 NOT NULL,
    per_authorization_limit numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    settlement_asset_id text NOT NULL,
    daily_limit numeric(38,18),
    monthly_limit numeric(38,18),
    cash_limit numeric(38,18),
    channel_online boolean DEFAULT true NOT NULL,
    channel_contactless boolean DEFAULT true NOT NULL,
    channel_atm boolean DEFAULT true NOT NULL,
    channel_abroad boolean DEFAULT true NOT NULL,
    card_type text DEFAULT 'virtual'::text NOT NULL,
    shipping_address jsonb,
    replaces_card_id uuid,
    replaced_by_card_id uuid,
    replace_reason text,
    frozen_by text,
    activated_at timestamp with time zone DEFAULT now(),
    uses_allowed integer,
    design_id text,
    delivery_speed text,
    residence_country text,
    CONSTRAINT cards_card_type CHECK ((card_type = ANY (ARRAY['virtual'::text, 'physical'::text]))),
    CONSTRAINT cards_cash_limit_positive CHECK (((cash_limit IS NULL) OR (cash_limit > (0)::numeric))),
    CONSTRAINT cards_cashback_bounded CHECK (((cashback_bps >= 0) AND (cashback_bps <= 10000))),
    CONSTRAINT cards_daily_limit_positive CHECK (((daily_limit IS NULL) OR (daily_limit > (0)::numeric))),
    CONSTRAINT cards_frozen_by_ck CHECK (((frozen_by IS NULL) OR (frozen_by = ANY (ARRAY['owner'::text, 'holder'::text, 'operator'::text])))),
    CONSTRAINT cards_limit_positive CHECK ((per_authorization_limit > (0)::numeric)),
    CONSTRAINT cards_monthly_limit_positive CHECK (((monthly_limit IS NULL) OR (monthly_limit > (0)::numeric))),
    CONSTRAINT cards_operator_freeze_status_ck CHECK (((frozen_by IS DISTINCT FROM 'operator'::text) OR (status = 'frozen'::bank.card_status))),
    CONSTRAINT cards_pan_tail_shape CHECK ((pan_tail ~ '^[0-9]{4}$'::text)),
    CONSTRAINT cards_physical_has_address CHECK (((card_type <> 'physical'::text) OR (shipping_address IS NOT NULL))),
    CONSTRAINT cards_replace_reason CHECK (((replace_reason IS NULL) OR (replace_reason = ANY (ARRAY['lost'::text, 'stolen'::text, 'damaged'::text])))),
    CONSTRAINT cards_replace_reason_with_successor CHECK ((((replaced_by_card_id IS NULL) AND (replace_reason IS NULL)) OR ((replaced_by_card_id IS NOT NULL) AND (replace_reason IS NOT NULL)))),
    CONSTRAINT cards_uses_allowed_positive CHECK (((uses_allowed IS NULL) OR (uses_allowed > 0)))
);

COMMENT ON COLUMN bank.cards.per_authorization_limit IS 'money: a POLICY ceiling on ONE authorisation; it does not fall as the card is used and no money path writes it';

COMMENT ON COLUMN bank.cards.daily_limit IS 'money: a POLICY ceiling for a UTC day; NULL means no ceiling; spend is summed from authorisation records';

COMMENT ON COLUMN bank.cards.monthly_limit IS 'money: a POLICY ceiling for a UTC month; NULL means no ceiling; not a running total';

COMMENT ON COLUMN bank.cards.cash_limit IS 'money: a POLICY ceiling for ATM cash in a UTC day; NULL means no ceiling; not a remaining balance';

CREATE TABLE bank.cash_out_requests (
    id uuid NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    linked_account_id uuid NOT NULL,
    rail text DEFAULT 'rail.bank'::text NOT NULL,
    status text NOT NULL,
    refusal_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    payout_rail text,
    payout_ref text,
    fee numeric(38,18),
    receive_amount numeric(38,18),
    receive_currency text,
    hold_ledger_tx_id text,
    settle_ledger_tx_id text,
    reverse_ledger_tx_id text,
    failure_code text,
    returned_amount numeric(38,18),
    return_ledger_tx_id text,
    completed_at timestamp with time zone,
    failed_at timestamp with time zone,
    returned_at timestamp with time zone,
    custodian text,
    partner_move_id text,
    partner_back_move_id text,
    partner_return_move_id text,
    cancelled_at timestamp with time zone,
    drive_refused_at timestamp with time zone,
    stray_checked_at timestamp with time zone,
    CONSTRAINT cash_out_requests_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT cash_out_requests_one_book_ck CHECK ((((custodian IS NULL) AND (partner_move_id IS NULL) AND (partner_back_move_id IS NULL) AND (partner_return_move_id IS NULL)) OR ((custodian IS NOT NULL) AND (hold_ledger_tx_id IS NULL) AND (settle_ledger_tx_id IS NULL) AND (reverse_ledger_tx_id IS NULL) AND (return_ledger_tx_id IS NULL)))),
    CONSTRAINT cash_out_requests_quote_ck CHECK ((((fee IS NULL) AND (receive_amount IS NULL) AND (receive_currency IS NULL)) OR ((fee >= (0)::numeric) AND (receive_amount > (0)::numeric) AND (receive_currency ~ '^[A-Z]{3,16}$'::text)))),
    CONSTRAINT cash_out_requests_rail_ck CHECK ((rail = 'rail.bank'::text)),
    CONSTRAINT cash_out_requests_returned_ck CHECK (((returned_amount IS NULL) OR ((returned_amount > (0)::numeric) AND (returned_amount <= amount)))),
    CONSTRAINT cash_out_requests_status_ck CHECK ((((status = 'refused'::text) AND (refusal_code IS NOT NULL) AND (payout_rail IS NULL) AND (hold_ledger_tx_id IS NULL) AND (partner_move_id IS NULL)) OR ((status = 'processing'::text) AND (refusal_code IS NULL) AND (payout_rail IS NOT NULL) AND (settle_ledger_tx_id IS NULL) AND (reverse_ledger_tx_id IS NULL) AND (partner_back_move_id IS NULL)) OR ((status = 'completed'::text) AND (payout_rail IS NOT NULL) AND (completed_at IS NOT NULL) AND (returned_amount IS NULL) AND (((hold_ledger_tx_id IS NOT NULL) AND (settle_ledger_tx_id IS NOT NULL)) OR (partner_move_id IS NOT NULL))) OR ((status = 'failed'::text) AND (payout_rail IS NOT NULL) AND (failure_code IS NOT NULL) AND (settle_ledger_tx_id IS NULL) AND (failed_at IS NOT NULL)) OR ((status = 'cancelled'::text) AND (payout_rail IS NOT NULL) AND (failure_code IS NOT NULL) AND (settle_ledger_tx_id IS NULL) AND (cancelled_at IS NOT NULL)) OR ((status = 'returned'::text) AND (returned_amount IS NOT NULL) AND (failure_code IS NOT NULL) AND (returned_at IS NOT NULL) AND (((settle_ledger_tx_id IS NOT NULL) AND (return_ledger_tx_id IS NOT NULL)) OR ((partner_move_id IS NOT NULL) AND (partner_return_move_id IS NOT NULL)))))),
    CONSTRAINT cash_out_requests_stray_check_ck CHECK ((((drive_refused_at IS NULL) AND (stray_checked_at IS NULL)) OR ((status = 'refused'::text) AND (drive_refused_at IS NOT NULL))))
);

COMMENT ON COLUMN bank.cash_out_requests.amount IS 'money: the amount the customer asked to cash out on one request; refused, or held, settled or given back under its own key';

COMMENT ON COLUMN bank.cash_out_requests.fee IS 'money: the partner''s fee for that one payout, copied once from its price; never charged from here';

COMMENT ON COLUMN bank.cash_out_requests.receive_amount IS 'money: what the partner said arrives for that one payout, copied once; not a balance';

COMMENT ON COLUMN bank.cash_out_requests.returned_amount IS 'money: a RECORD of what came back on one returned payout; credited once with its ledger tx id';

CREATE TABLE bank.customer_onramps (
    id uuid NOT NULL,
    user_id text NOT NULL,
    quote_id uuid NOT NULL,
    method text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    pay_amount numeric(38,18) NOT NULL,
    fee numeric(38,18) NOT NULL,
    rate numeric(38,18) NOT NULL,
    pay_currency text NOT NULL,
    status text DEFAULT 'pending_payment'::text NOT NULL,
    simulated boolean DEFAULT true NOT NULL,
    partner_rail text NOT NULL,
    hosted_url text,
    bank_reference text,
    bank_account_name text,
    bank_account_ref text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT customer_onramps_amount_ck CHECK (((amount > (0)::numeric) AND (pay_amount > (0)::numeric) AND (fee >= (0)::numeric) AND (rate > (0)::numeric))),
    CONSTRAINT customer_onramps_instruction_ck CHECK ((((hosted_url IS NOT NULL) AND (bank_reference IS NULL) AND (bank_account_name IS NULL) AND (bank_account_ref IS NULL)) OR ((hosted_url IS NULL) AND (bank_reference IS NOT NULL) AND (bank_account_name IS NOT NULL) AND (bank_account_ref IS NOT NULL)))),
    CONSTRAINT customer_onramps_method_ck CHECK ((method = ANY (ARRAY['card'::text, 'bank_transfer'::text, 'pay_by_bank'::text, 'wallet_pay'::text]))),
    CONSTRAINT customer_onramps_simulated_ck CHECK ((simulated = true)),
    CONSTRAINT customer_onramps_status_ck CHECK ((status = 'pending_payment'::text))
);

COMMENT ON COLUMN bank.customer_onramps.amount IS 'money: a copy of the quote amount on one partner instruction; this row does not credit the ledger';

COMMENT ON COLUMN bank.customer_onramps.pay_amount IS 'money: the pay amount copied onto that instruction; written once';

COMMENT ON COLUMN bank.customer_onramps.fee IS 'money: the fee copied onto that instruction; written once';

COMMENT ON COLUMN bank.customer_onramps.rate IS 'money: the rate copied onto that instruction; written once';

CREATE TABLE bank.dd_collections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    mandate_id text NOT NULL,
    collection_id text NOT NULL,
    user_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    due_at timestamp with time zone NOT NULL,
    status text DEFAULT 'upcoming'::text NOT NULL,
    failure_code text,
    ledger_tx_id text,
    presented_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    guarantee_ends_at timestamp with time zone,
    partner_move_id text,
    CONSTRAINT dd_collections_amount_positive_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT dd_collections_collection_id_ck CHECK ((collection_id ~ '^[A-Za-z0-9._-]{1,64}$'::text)),
    CONSTRAINT dd_collections_failure_ck CHECK (((status = ANY (ARRAY['failed'::text, 'rejected'::text])) = (failure_code IS NOT NULL))),
    CONSTRAINT dd_collections_guarantee_ck CHECK (((guarantee_ends_at IS NULL) OR (status = 'collected'::text))),
    CONSTRAINT dd_collections_posted_ck CHECK (
CASE
    WHEN (status = 'collected'::text) THEN ((ledger_tx_id IS NOT NULL) <> (partner_move_id IS NOT NULL))
    ELSE ((ledger_tx_id IS NULL) AND (partner_move_id IS NULL))
END),
    CONSTRAINT dd_collections_status_ck CHECK ((status = ANY (ARRAY['upcoming'::text, 'processing'::text, 'collected'::text, 'failed'::text, 'rejected'::text])))
);

COMMENT ON COLUMN bank.dd_collections.amount IS 'money: a RECORD of what a creditor presented for one direct debit collection; written once';

CREATE TABLE bank.dd_mandates (
    id text NOT NULL,
    user_id uuid NOT NULL,
    scheme text NOT NULL,
    creditor_id text NOT NULL,
    creditor_name text NOT NULL,
    reference text NOT NULL,
    asset_id text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    blocked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dd_mandates_blocked_at_ck CHECK (((status = 'blocked'::text) = (blocked_at IS NOT NULL))),
    CONSTRAINT dd_mandates_creditor_ck CHECK ((((length(creditor_id) >= 1) AND (length(creditor_id) <= 64)) AND ((length(creditor_name) >= 1) AND (length(creditor_name) <= 140)))),
    CONSTRAINT dd_mandates_id_ck CHECK ((id ~ '^[A-Za-z0-9._-]{1,64}$'::text)),
    CONSTRAINT dd_mandates_reference_ck CHECK (((length(reference) >= 1) AND (length(reference) <= 140))),
    CONSTRAINT dd_mandates_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'blocked'::text])))
);

CREATE TABLE bank.dd_refund_requests (
    collection_row_id uuid NOT NULL,
    user_id uuid NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'requested'::text NOT NULL,
    guarantee_ends_at timestamp with time zone NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dd_refund_requests_reason_ck CHECK (((length(reason) >= 1) AND (length(reason) <= 500))),
    CONSTRAINT dd_refund_requests_status_ck CHECK ((status = 'requested'::text))
);

CREATE TABLE bank.deposit_addresses (
    user_id text NOT NULL,
    asset_id text NOT NULL,
    network_id text NOT NULL,
    address text NOT NULL,
    memo text,
    qr_payload text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    address_index integer DEFAULT 0 NOT NULL,
    label text,
    expires_at timestamp with time zone,
    CONSTRAINT deposit_addresses_address_ck CHECK (((length(btrim(address)) > 0) AND (address = btrim(address)))),
    CONSTRAINT deposit_addresses_index_ck CHECK ((((address_index >= 0) AND (address_index <= 9999)) AND ((address_index = 0) = (expires_at IS NULL)))),
    CONSTRAINT deposit_addresses_label_ck CHECK (((label IS NULL) OR (((length(label) >= 1) AND (length(label) <= 40)) AND (label = btrim(label)))))
);

CREATE TABLE bank.destination_approval_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    destination_id uuid NOT NULL,
    seq integer NOT NULL,
    token_hash text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    mailed_at timestamp with time zone,
    mail_id uuid,
    used_at timestamp with time zone,
    CONSTRAINT destination_approval_links_expiry_ck CHECK ((expires_at > created_at)),
    CONSTRAINT destination_approval_links_hash_ck CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT destination_approval_links_seq_ck CHECK ((seq >= 1))
);

CREATE TABLE bank.destination_fraud_list (
    network text NOT NULL,
    address_key text NOT NULL,
    listed boolean NOT NULL,
    revision integer NOT NULL,
    reason text NOT NULL,
    approved_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT destination_fraud_list_address_ck CHECK ((((length(address_key) >= 1) AND (length(address_key) <= 256)) AND (address_key !~ '\s'::text))),
    CONSTRAINT destination_fraud_list_approved_by_ck CHECK ((length(btrim(approved_by)) > 0)),
    CONSTRAINT destination_fraud_list_network_ck CHECK (((network = '*'::text) OR (network ~ '^[a-z0-9_-]{1,32}$'::text))),
    CONSTRAINT destination_fraud_list_reason_ck CHECK ((length(btrim(reason)) >= 10)),
    CONSTRAINT destination_fraud_list_revision_ck CHECK ((revision >= 1))
);

CREATE TABLE bank.destination_fraud_list_history (
    network text NOT NULL,
    address_key text NOT NULL,
    revision integer NOT NULL,
    change_key text NOT NULL,
    listed boolean NOT NULL,
    reason text NOT NULL,
    requested_by text NOT NULL,
    approved_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT destination_fraud_list_history_people_ck CHECK (((length(btrim(requested_by)) > 0) AND (length(btrim(approved_by)) > 0))),
    CONSTRAINT destination_fraud_list_history_revision_ck CHECK ((revision >= 1))
);

CREATE TABLE bank.dormancy_notices (
    user_id text NOT NULL,
    asset_id text NOT NULL,
    debit_date text NOT NULL,
    fee numeric(38,18) NOT NULL,
    inactive_days integer NOT NULL,
    rule_version text NOT NULL,
    state text DEFAULT 'noticed'::text NOT NULL,
    partner_move_id text,
    noticed_at timestamp with time zone NOT NULL,
    settled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT dormancy_notices_date_ck CHECK ((debit_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'::text)),
    CONSTRAINT dormancy_notices_fee_positive CHECK ((fee > (0)::numeric)),
    CONSTRAINT dormancy_notices_state_ck CHECK ((((state = 'noticed'::text) AND (settled_at IS NULL) AND (partner_move_id IS NULL)) OR ((state = ANY (ARRAY['cancelled'::text, 'skipped_zero'::text, 'skipped_insufficient'::text])) AND (settled_at IS NOT NULL) AND (partner_move_id IS NULL)) OR ((state = 'charged'::text) AND (settled_at IS NOT NULL) AND (partner_move_id IS NOT NULL))))
);

COMMENT ON COLUMN bank.dormancy_notices.fee IS 'money: a RECORD of the fee one notice named; the debit, if any, is the partner move it names';

CREATE TABLE bank.earn_pool_status_changes (
    pool_id uuid NOT NULL,
    revision integer NOT NULL,
    status bank.pool_status NOT NULL,
    previous_status bank.pool_status NOT NULL,
    reason text NOT NULL,
    approval_id text NOT NULL,
    requested_by text NOT NULL,
    approved_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT earn_pool_status_changes_changed_ck CHECK ((status <> previous_status)),
    CONSTRAINT earn_pool_status_changes_revision_ck CHECK ((revision > 0))
);

CREATE TABLE bank.earn_pools (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    asset_id text NOT NULL,
    kind bank.pool_kind NOT NULL,
    name text NOT NULL,
    apr_bps numeric(8,0) NOT NULL,
    term_days integer,
    min_deposit numeric(38,18),
    status bank.pool_status DEFAULT 'open'::bank.pool_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    unbonding_days integer,
    status_revision integer DEFAULT 0 NOT NULL,
    CONSTRAINT earn_pools_apr_sane_ck CHECK (((apr_bps >= (0)::numeric) AND (apr_bps <= (1000000)::numeric))),
    CONSTRAINT earn_pools_min_deposit_non_negative_ck CHECK (((min_deposit IS NULL) OR (min_deposit >= (0)::numeric))),
    CONSTRAINT earn_pools_status_revision_ck CHECK ((status_revision >= 0)),
    CONSTRAINT earn_pools_term_matches_kind_ck CHECK ((((kind = 'fixed'::bank.pool_kind) AND (term_days IS NOT NULL) AND (term_days > 0)) OR ((kind = 'flexible'::bank.pool_kind) AND (term_days IS NULL)))),
    CONSTRAINT earn_pools_unbonding_flexible_ck CHECK (((unbonding_days IS NULL) OR ((kind = 'flexible'::bank.pool_kind) AND (unbonding_days > 0) AND (unbonding_days <= 365))))
);

COMMENT ON COLUMN bank.earn_pools.min_deposit IS 'money: a POLICY floor on a single deposit';

CREATE TABLE bank.earn_positions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pool_id uuid NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    principal numeric(38,18) NOT NULL,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    matures_at timestamp with time zone,
    status bank.position_status DEFAULT 'pending'::bank.position_status NOT NULL,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    auto_renew boolean DEFAULT false NOT NULL,
    unbonding_started_at timestamp with time zone,
    unbonds_at timestamp with time zone,
    CONSTRAINT earn_positions_auto_renew_fixed_ck CHECK (((NOT auto_renew) OR (matures_at IS NOT NULL))),
    CONSTRAINT earn_positions_maturity_after_open_ck CHECK (((matures_at IS NULL) OR (matures_at > opened_at))),
    CONSTRAINT earn_positions_principal_positive_ck CHECK ((principal > (0)::numeric)),
    CONSTRAINT earn_positions_unbonding_pair_ck CHECK ((((unbonding_started_at IS NULL) AND (unbonds_at IS NULL)) OR ((unbonding_started_at IS NOT NULL) AND (unbonds_at > unbonding_started_at))))
);

COMMENT ON COLUMN bank.earn_positions.principal IS 'money: the deposit RECORD; interest is paid to available, never added here';

CREATE TABLE bank.earn_rate_changes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pool_id uuid NOT NULL,
    rate_bps integer NOT NULL,
    effective_at timestamp with time zone NOT NULL,
    reason text,
    approval_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT earn_rate_changes_rate_ck CHECK ((rate_bps >= 0)),
    CONSTRAINT earn_rate_changes_reason_ck CHECK (((reason IS NULL) OR ((char_length(btrim(reason)) >= 3) AND (char_length(btrim(reason)) <= 300))))
);

CREATE TABLE bank.earn_renewals (
    position_id uuid NOT NULL,
    term integer NOT NULL,
    previous_matures_at timestamp with time zone NOT NULL,
    matures_at timestamp with time zone NOT NULL,
    principal numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT earn_renewals_later_ck CHECK ((matures_at > previous_matures_at)),
    CONSTRAINT earn_renewals_principal_ck CHECK ((principal > (0)::numeric)),
    CONSTRAINT earn_renewals_term_ck CHECK ((term > 0))
);

COMMENT ON COLUMN bank.earn_renewals.principal IS 'money: a RECORD of the amount one renewed term holds; written once, nothing posts with it';

CREATE TABLE bank.global_incoming_links (
    id uuid NOT NULL,
    reference text NOT NULL,
    send_id uuid NOT NULL,
    linked_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.global_quotes (
    id uuid NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount text NOT NULL,
    to_currency text NOT NULL,
    rate text NOT NULL,
    fee text NOT NULL,
    fee_asset text NOT NULL,
    receive_amount text NOT NULL,
    valid_until timestamp with time zone NOT NULL,
    eta text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT global_quotes_decimals_ck CHECK (((amount ~ '^[0-9]+(\.[0-9]{1,18})?$'::text) AND (rate ~ '^[0-9]+(\.[0-9]{1,18})?$'::text) AND (fee ~ '^[0-9]+(\.[0-9]{1,18})?$'::text) AND (receive_amount ~ '^[0-9]+(\.[0-9]{1,18})?$'::text)))
);

CREATE TABLE bank.global_recipients (
    id uuid NOT NULL,
    user_id text NOT NULL,
    idempotency_key text NOT NULL,
    label text,
    name text NOT NULL,
    account text NOT NULL,
    account_kind text NOT NULL,
    bic text,
    country text NOT NULL,
    removed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT global_recipients_country_ck CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT global_recipients_kind_ck CHECK ((account_kind = ANY (ARRAY['iban'::text, 'ifsc'::text, 'account_number'::text])))
);

CREATE TABLE bank.global_send_holds (
    id uuid NOT NULL,
    send_id uuid NOT NULL,
    hold_key text NOT NULL,
    reason text NOT NULL,
    placed_by text NOT NULL,
    state text NOT NULL,
    info_request text,
    proof_name text,
    proof_type text,
    proof_size integer,
    proof_sha256 text,
    proof_bytes bytea,
    proof_uploaded_at timestamp with time zone,
    released_by text,
    released_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT global_send_holds_info_ck CHECK (((info_request IS NULL) OR ((char_length(info_request) >= 1) AND (char_length(info_request) <= 1000)))),
    CONSTRAINT global_send_holds_proof_ck CHECK ((((proof_sha256 IS NULL) AND (proof_bytes IS NULL) AND (proof_uploaded_at IS NULL)) OR ((proof_sha256 ~ '^[0-9a-f]{64}$'::text) AND (proof_bytes IS NOT NULL) AND (proof_uploaded_at IS NOT NULL)))),
    CONSTRAINT global_send_holds_reason_ck CHECK (((char_length(reason) >= 1) AND (char_length(reason) <= 500))),
    CONSTRAINT global_send_holds_released_ck CHECK (((state = ANY (ARRAY['released'::text, 'cancelled'::text])) = (released_by IS NOT NULL))),
    CONSTRAINT global_send_holds_state_ck CHECK ((state = ANY (ARRAY['requested'::text, 'under_review'::text, 'released'::text, 'cancelled'::text])))
);

CREATE TABLE bank.global_sends (
    id uuid NOT NULL,
    user_id text NOT NULL,
    idempotency_key text NOT NULL,
    from_space_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount text NOT NULL,
    to_currency text NOT NULL,
    recipient_id uuid NOT NULL,
    country text NOT NULL,
    delivery_method text NOT NULL,
    compliance text,
    status text NOT NULL,
    failure_code text,
    failure_blocker text,
    provider_ref text,
    quote_rate text,
    quote_fee text,
    quote_fee_asset text,
    quote_receive text,
    quote_valid_until timestamp with time zone,
    quote_eta text,
    ledger_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_by text,
    return_ref text,
    returned_by text,
    returned_at timestamp with time zone,
    refund_operator_id text,
    refunded_at timestamp with time zone,
    recall_reason text,
    recall_requested_at timestamp with time zone,
    quote_id uuid,
    submit_attempted_at timestamp with time zone,
    submit_refused_at timestamp with time zone,
    CONSTRAINT global_sends_amount_ck CHECK ((amount ~ '^[0-9]+(\.[0-9]{1,18})?$'::text)),
    CONSTRAINT global_sends_cancelled_ck CHECK ((((status = 'cancelled'::text) = (cancelled_by IS NOT NULL)) AND ((cancelled_by IS NULL) OR (cancelled_by = ANY (ARRAY['customer'::text, 'auto'::text]))) AND ((status <> 'cancelled'::text) OR (ledger_tx_id IS NULL)))),
    CONSTRAINT global_sends_failed_ck CHECK ((((status = 'failed'::text) AND (failure_code IS NOT NULL) AND (ledger_tx_id IS NULL)) OR ((status <> 'failed'::text) AND (failure_code IS NULL)))),
    CONSTRAINT global_sends_recall_ck CHECK ((((recall_reason IS NULL) = (recall_requested_at IS NULL)) AND ((recall_reason IS NULL) OR ((char_length(recall_reason) >= 1) AND (char_length(recall_reason) <= 500))))),
    CONSTRAINT global_sends_return_ck CHECK ((((status = ANY (ARRAY['returned'::text, 'refunded'::text])) = ((return_ref IS NOT NULL) AND (returned_by IS NOT NULL) AND (returned_at IS NOT NULL))) AND ((status <> ALL (ARRAY['returned'::text, 'refunded'::text])) OR (ledger_tx_id IS NOT NULL)) AND ((status = 'refunded'::text) = ((refund_operator_id IS NOT NULL) AND (refunded_at IS NOT NULL))))),
    CONSTRAINT global_sends_status_ck CHECK ((status = ANY (ARRAY['submitted'::text, 'held'::text, 'sent'::text, 'on_the_way'::text, 'arrived'::text, 'failed'::text, 'cancelled'::text, 'returned'::text, 'refunded'::text]))),
    CONSTRAINT global_sends_submit_refused_ck CHECK (((submit_refused_at IS NULL) OR (submit_attempted_at IS NOT NULL)))
);

CREATE TABLE bank.income_sorter_legs (
    sorter_id uuid NOT NULL,
    "position" smallint NOT NULL,
    space_id uuid NOT NULL,
    share_bp integer NOT NULL,
    CONSTRAINT income_sorter_legs_position_ck CHECK ((("position" >= 0) AND ("position" <= 9))),
    CONSTRAINT income_sorter_legs_share_ck CHECK (((share_bp >= 1) AND (share_bp <= 10000)))
);

CREATE TABLE bank.income_sorter_run_legs (
    run_id uuid NOT NULL,
    "position" smallint NOT NULL,
    space_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    ledger_tx_id text,
    rejection_code text,
    settled_at timestamp with time zone,
    attempted_at timestamp with time zone,
    CONSTRAINT income_sorter_run_legs_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT income_sorter_run_legs_settled_ck CHECK (((status = 'settled'::text) = (ledger_tx_id IS NOT NULL))),
    CONSTRAINT income_sorter_run_legs_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'settled'::text, 'rejected'::text])))
);

COMMENT ON COLUMN bank.income_sorter_run_legs.amount IS 'money: an INSTRUCTION fixed when the run is made: one split of that payment; written once';

CREATE TABLE bank.income_sorter_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sorter_id uuid NOT NULL,
    credit_transfer_id text NOT NULL,
    credit_tx_id text NOT NULL,
    credit_amount numeric(38,18) NOT NULL,
    credit_posted_at timestamp with time zone NOT NULL,
    skipped_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    driven_at timestamp with time zone,
    CONSTRAINT income_sorter_runs_amount_ck CHECK ((credit_amount > (0)::numeric)),
    CONSTRAINT income_sorter_runs_skip_ck CHECK (((skipped_reason IS NULL) OR (skipped_reason = ANY (ARRAY['below_minimum'::text, 'terms_unset'::text]))))
);

COMMENT ON COLUMN bank.income_sorter_runs.credit_amount IS 'money: a RECORD of one posted payment from another person, as the ledger booked it; written once';

CREATE TABLE bank.income_sorters (
    id uuid NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    cancelled_at timestamp with time zone,
    CONSTRAINT income_sorters_cancelled_ck CHECK (((status = 'cancelled'::text) = (cancelled_at IS NOT NULL))),
    CONSTRAINT income_sorters_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'cancelled'::text])))
);

CREATE TABLE bank.interest_accruals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    pool_id uuid NOT NULL,
    accrual_date date NOT NULL,
    rate_bps numeric(8,0) NOT NULL,
    paid_amount numeric(38,18) NOT NULL,
    recipients integer DEFAULT 0 NOT NULL,
    ledger_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    planned_payouts jsonb,
    CONSTRAINT interest_accruals_paid_non_negative_ck CHECK ((paid_amount >= (0)::numeric)),
    CONSTRAINT interest_accruals_recipients_non_negative_ck CHECK ((recipients >= 0))
);

COMMENT ON COLUMN bank.interest_accruals.paid_amount IS 'money: a RECORD of one day; summing the table is the lifetime figure';

CREATE TABLE bank.limit_increase_requests (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    asset_id text NOT NULL,
    kind text NOT NULL,
    requested numeric(38,18) NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    granted numeric(38,18),
    decided_by text,
    decision_note text,
    decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT limit_increase_requests_decided_ck CHECK (((status = 'open'::text) = (decided_by IS NULL))),
    CONSTRAINT limit_increase_requests_granted_ck CHECK ((((status = 'approved'::text) = (granted IS NOT NULL)) AND ((granted IS NULL) OR (granted > (0)::numeric)))),
    CONSTRAINT limit_increase_requests_kind_ck CHECK ((kind = ANY (ARRAY['per_transfer'::text, 'daily'::text]))),
    CONSTRAINT limit_increase_requests_requested_ck CHECK ((requested > (0)::numeric)),
    CONSTRAINT limit_increase_requests_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'approved'::text, 'declined'::text])))
);

COMMENT ON COLUMN bank.limit_increase_requests.requested IS 'money: the limit a customer ASKED for; a request, never a balance';

COMMENT ON COLUMN bank.limit_increase_requests.granted IS 'money: a POLICY ceiling compliance granted one customer; no money path writes it';

CREATE TABLE bank.linked_bank_accounts (
    id uuid NOT NULL,
    user_id text NOT NULL,
    label text NOT NULL,
    holder_name text NOT NULL,
    iban text NOT NULL,
    country text NOT NULL,
    state text DEFAULT 'unverified'::text NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    CONSTRAINT linked_bank_accounts_country_ck CHECK ((country = substr(iban, 1, 2))),
    CONSTRAINT linked_bank_accounts_holder_ck CHECK (((length(holder_name) >= 1) AND (length(holder_name) <= 140))),
    CONSTRAINT linked_bank_accounts_iban_ck CHECK ((iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$'::text)),
    CONSTRAINT linked_bank_accounts_label_ck CHECK (((length(label) >= 1) AND (length(label) <= 64))),
    CONSTRAINT linked_bank_accounts_state_ck CHECK ((((state = 'unverified'::text) AND (verified_at IS NULL)) OR ((state = 'verified'::text) AND (verified_at IS NOT NULL))))
);

CREATE TABLE bank.loan_adjustments (
    id uuid NOT NULL,
    loan_id uuid NOT NULL,
    kind text NOT NULL,
    amount numeric(38,18) NOT NULL,
    reason text NOT NULL,
    proposed_by text NOT NULL,
    approved_by text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT loan_adjustments_amount_ck CHECK ((amount <> (0)::numeric)),
    CONSTRAINT loan_adjustments_four_eyes_ck CHECK ((lower(btrim(proposed_by)) <> lower(btrim(approved_by)))),
    CONSTRAINT loan_adjustments_kind_ck CHECK ((kind = 'interest_correction'::text)),
    CONSTRAINT loan_adjustments_reason_ck CHECK (((char_length(btrim(reason)) >= 3) AND (char_length(btrim(reason)) <= 500)))
);

COMMENT ON COLUMN bank.loan_adjustments.amount IS 'money: a RECORD of one approved interest correction, signed; written once and never edited (append-only trigger)';

CREATE TABLE bank.loan_collateral_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    loan_id uuid NOT NULL,
    sequence integer NOT NULL,
    direction bank.collateral_direction NOT NULL,
    amount numeric(38,18) NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    ledger_tx_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT loan_collateral_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT loan_collateral_events_settled_has_tx_ck CHECK (((status <> 'settled'::bank.loan_event_status) OR ((ledger_tx_id IS NOT NULL) AND (settled_at IS NOT NULL))))
);

COMMENT ON COLUMN bank.loan_collateral_events.amount IS 'money: a RECORD of one completed lock or release; written once with its ledger tx id';

CREATE TABLE bank.loan_interest_accruals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    loan_id uuid NOT NULL,
    accrual_date date NOT NULL,
    rate_bps integer NOT NULL,
    principal_basis numeric(38,18) NOT NULL,
    interest_amount numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

COMMENT ON COLUMN bank.loan_interest_accruals.principal_basis IS 'money: the debt one day was computed against; a SNAPSHOT so that day is re-derivable';

COMMENT ON COLUMN bank.loan_interest_accruals.interest_amount IS 'money: a RECORD of one day''s charge; summing the table is the lifetime figure';

CREATE TABLE bank.loan_liquidations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    loan_id uuid NOT NULL,
    tranche integer NOT NULL,
    ltv_bps integer NOT NULL,
    mark_price numeric(38,18) NOT NULL,
    grace_waived boolean DEFAULT false NOT NULL,
    collateral_sold numeric(38,18) NOT NULL,
    proceeds numeric(38,18) NOT NULL,
    principal_repaid numeric(38,18) NOT NULL,
    interest_repaid numeric(38,18) NOT NULL,
    penalty numeric(38,18) NOT NULL,
    surplus_returned numeric(38,18) NOT NULL,
    shortfall numeric(38,18) DEFAULT 0 NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    ledger_tx_id text,
    bad_debt_ledger_tx_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT loan_liquidation_fully_allocated CHECK (((((principal_repaid + interest_repaid) + penalty) + surplus_returned) = proceeds)),
    CONSTRAINT loan_liquidation_no_surplus_with_shortfall CHECK (((surplus_returned = (0)::numeric) OR (shortfall = (0)::numeric))),
    CONSTRAINT loan_liquidation_non_negative CHECK (((principal_repaid >= (0)::numeric) AND (interest_repaid >= (0)::numeric) AND (penalty >= (0)::numeric) AND (surplus_returned >= (0)::numeric) AND (shortfall >= (0)::numeric))),
    CONSTRAINT loan_liquidation_positive CHECK (((collateral_sold > (0)::numeric) AND (proceeds > (0)::numeric) AND (mark_price > (0)::numeric))),
    CONSTRAINT loan_liquidations_settled_has_tx_ck CHECK (((status <> 'settled'::bank.loan_event_status) OR ((ledger_tx_id IS NOT NULL) AND (settled_at IS NOT NULL)))),
    CONSTRAINT loan_liquidations_shortfall_has_bad_debt_tx_ck CHECK (((shortfall = (0)::numeric) OR (bad_debt_ledger_tx_id IS NOT NULL)))
);

COMMENT ON COLUMN bank.loan_liquidations.mark_price IS 'money: the PRICE one rung executed at, for the dispute nobody wants to have';

COMMENT ON COLUMN bank.loan_liquidations.collateral_sold IS 'money: a RECORD of one completed rung; written once';

COMMENT ON COLUMN bank.loan_liquidations.proceeds IS 'money: a RECORD of one completed rung; the four allocations below must sum to it';

COMMENT ON COLUMN bank.loan_liquidations.principal_repaid IS 'money: a RECORD of one completed rung; written once';

COMMENT ON COLUMN bank.loan_liquidations.interest_repaid IS 'money: a RECORD of one completed rung; written once';

COMMENT ON COLUMN bank.loan_liquidations.penalty IS 'money: a RECORD of one completed rung; written once';

COMMENT ON COLUMN bank.loan_liquidations.surplus_returned IS 'money: a RECORD of what went back to the borrower; written once';

COMMENT ON COLUMN bank.loan_liquidations.shortfall IS 'money: a RECORD of bad debt crystallised on a closing rung; written once';

CREATE TABLE bank.loan_margin_calls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    loan_id uuid NOT NULL,
    sequence integer NOT NULL,
    ltv_bps integer NOT NULL,
    cure_collateral_amount numeric(38,18) NOT NULL,
    called_at timestamp with time zone DEFAULT now() NOT NULL,
    grace_expires_at timestamp with time zone NOT NULL,
    notified_at timestamp with time zone,
    notify_error text,
    cleared_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT loan_margin_call_cure_non_negative CHECK ((cure_collateral_amount >= (0)::numeric))
);

COMMENT ON COLUMN bank.loan_margin_calls.cure_collateral_amount IS 'money: a FIGURE quoted at one instant; the next mark writes a new row rather than revising this one';

CREATE TABLE bank.loan_product_rate_changes (
    id bigint NOT NULL,
    product_id uuid NOT NULL,
    apr_bps integer NOT NULL,
    previous_apr_bps integer NOT NULL,
    reason text NOT NULL,
    approval_id text NOT NULL,
    approved_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT loan_product_rate_changes_bps_ck CHECK ((((apr_bps >= 0) AND (apr_bps <= 10000)) AND ((previous_apr_bps >= 0) AND (previous_apr_bps <= 10000)))),
    CONSTRAINT loan_product_rate_changes_changed_ck CHECK ((apr_bps <> previous_apr_bps)),
    CONSTRAINT loan_product_rate_changes_reason_ck CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 300)))
);

CREATE SEQUENCE bank.loan_product_rate_changes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE bank.loan_product_rate_changes_id_seq OWNED BY bank.loan_product_rate_changes.id;

CREATE TABLE bank.loan_products (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    debt_asset_id text NOT NULL,
    collateral_asset_id text NOT NULL,
    quote_asset_id text NOT NULL,
    apr_bps integer NOT NULL,
    max_ltv_bps integer NOT NULL,
    margin_call_ltv_bps integer NOT NULL,
    liquidation_ltv_bps integer NOT NULL,
    insolvency_ltv_bps integer NOT NULL,
    target_ltv_bps integer NOT NULL,
    penalty_bps integer NOT NULL,
    max_tranche_bps integer NOT NULL,
    grace_seconds integer NOT NULL,
    min_principal numeric(38,18),
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT loan_products_cross_asset CHECK ((debt_asset_id <> collateral_asset_id)),
    CONSTRAINT loan_products_min_principal_non_negative_ck CHECK (((min_principal IS NULL) OR (min_principal >= (0)::numeric)))
);

COMMENT ON COLUMN bank.loan_products.min_principal IS 'money: a POLICY floor on a single draw; no money path writes it';

CREATE TABLE bank.loan_repayments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    loan_id uuid NOT NULL,
    sequence integer NOT NULL,
    interest_amount numeric(38,18) NOT NULL,
    principal_amount numeric(38,18) NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    ledger_tx_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT loan_repayment_non_negative CHECK (((interest_amount >= (0)::numeric) AND (principal_amount >= (0)::numeric))),
    CONSTRAINT loan_repayment_not_empty CHECK (((interest_amount + principal_amount) > (0)::numeric)),
    CONSTRAINT loan_repayments_settled_has_tx_ck CHECK (((status <> 'settled'::bank.loan_event_status) OR ((ledger_tx_id IS NOT NULL) AND (settled_at IS NOT NULL))))
);

COMMENT ON COLUMN bank.loan_repayments.interest_amount IS 'money: a RECORD of one completed repayment; written once';

COMMENT ON COLUMN bank.loan_repayments.principal_amount IS 'money: a RECORD of one completed repayment; written once';

CREATE TABLE bank.loan_reserve_fundings (
    funding_id text NOT NULL,
    debt_asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    ledger_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT loan_reserve_fundings_amount_positive CHECK ((amount > (0)::numeric))
);

COMMENT ON COLUMN bank.loan_reserve_fundings.amount IS 'money: a RECORD of one successful reserve fund post; the independent half of reconcileReserve (B-02)';

CREATE TABLE bank.loans (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    product_id uuid NOT NULL,
    user_id text NOT NULL,
    debt_asset_id text NOT NULL,
    collateral_asset_id text NOT NULL,
    quote_asset_id text NOT NULL,
    apr_bps integer NOT NULL,
    principal numeric(38,18) NOT NULL,
    status bank.loan_status DEFAULT 'pending'::bank.loan_status NOT NULL,
    draw_ledger_tx_id text,
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    drawn_at timestamp with time zone,
    margin_called_at timestamp with time zone,
    last_mark_price numeric(38,18),
    last_marked_at timestamp with time zone,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    opening_collateral numeric(38,18),
    margin_call_ltv_bps integer,
    liquidation_ltv_bps integer,
    CONSTRAINT loans_cross_asset CHECK ((debt_asset_id <> collateral_asset_id)),
    CONSTRAINT loans_opening_collateral_positive CHECK (((opening_collateral IS NULL) OR (opening_collateral > (0)::numeric))),
    CONSTRAINT loans_principal_positive CHECK ((principal > (0)::numeric))
);

COMMENT ON COLUMN bank.loans.principal IS 'money: the amount DRAWN at open; recorded once, never revised — interest lives in its own table';

COMMENT ON COLUMN bank.loans.last_mark_price IS 'money: a PRICE, not a holding — what one unit of collateral was worth at the last accepted mark';

COMMENT ON COLUMN bank.loans.opening_collateral IS 'money: the opening PLEDGE amount at open — a TERM for id-reuse compares, write-once; live holdings are ledger + collateral events';

CREATE TABLE bank.own_moves (
    id uuid NOT NULL,
    user_id text NOT NULL,
    direction text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    wallet text NOT NULL,
    status text NOT NULL,
    partner_ref text,
    delivery_tx text,
    deposit_tx text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    deposit_at timestamp with time zone,
    CONSTRAINT own_moves_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT own_moves_deposit_after_sent_ck CHECK (((deposit_tx IS NULL) OR (status = 'sent'::text))),
    CONSTRAINT own_moves_deposit_ck CHECK (((deposit_tx IS NULL) = (deposit_at IS NULL))),
    CONSTRAINT own_moves_direction_ck CHECK ((direction = 'in'::text)),
    CONSTRAINT own_moves_sent_ck CHECK (((status = 'sent'::text) = ((partner_ref IS NOT NULL) AND (delivery_tx IS NOT NULL) AND (sent_at IS NOT NULL)))),
    CONSTRAINT own_moves_status_ck CHECK ((status = ANY (ARRAY['opening'::text, 'sent'::text])))
);

COMMENT ON COLUMN bank.own_moves.amount IS 'money: an INSTRUCTION: one move between the person''s own partner account and wallet under its id; the partner and the venue record the money';

CREATE TABLE bank.partner_refusal_counts (
    day date NOT NULL,
    refused_by text NOT NULL,
    cause text NOT NULL,
    kind text NOT NULL,
    count bigint NOT NULL,
    CONSTRAINT partner_refusal_counts_count_ck CHECK ((count >= 1)),
    CONSTRAINT partner_refusal_counts_refused_by_ck CHECK ((refused_by = ANY (ARRAY['posting_freeze'::text, 'partner_stop'::text])))
);

CREATE TABLE bank.partner_stop_history (
    partner_id text NOT NULL,
    revision integer NOT NULL,
    change_key text NOT NULL,
    stopped_kinds text[] NOT NULL,
    reason text NOT NULL,
    approved_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT partner_stop_history_revision_ck CHECK ((revision >= 1))
);

CREATE TABLE bank.partner_stops (
    partner_id text NOT NULL,
    stopped_kinds text[] NOT NULL,
    revision integer NOT NULL,
    reason text NOT NULL,
    approved_by text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT partner_stops_kinds_ck CHECK ((stopped_kinds <@ ARRAY['bank_move'::text, 'card_hold'::text, 'card_capture'::text, 'card_release'::text, 'card_refund'::text])),
    CONSTRAINT partner_stops_revision_ck CHECK ((revision >= 1))
);

CREATE TABLE bank.pay_group_expense_parts (
    expense_id uuid NOT NULL,
    "position" integer NOT NULL,
    user_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    CONSTRAINT pay_group_expense_parts_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT pay_group_expense_parts_position_ck CHECK (("position" >= 0))
);

COMMENT ON COLUMN bank.pay_group_expense_parts.amount IS 'money: a RECORD of one member''s part of a group expense; written once, never posted';

CREATE TABLE bank.pay_group_expenses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    group_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    paid_by text NOT NULL,
    amount numeric(38,18) NOT NULL,
    mode text NOT NULL,
    note text,
    created_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pay_group_expenses_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT pay_group_expenses_key_ck CHECK (((length(btrim(idempotency_key)) >= 8) AND (length(btrim(idempotency_key)) <= 64))),
    CONSTRAINT pay_group_expenses_mode_ck CHECK ((mode = ANY (ARRAY['even'::text, 'exact'::text]))),
    CONSTRAINT pay_group_expenses_note_ck CHECK (((note IS NULL) OR (((char_length(note) >= 1) AND (char_length(note) <= 140)) AND (note !~ '[[:cntrl:]]'::text))))
);

COMMENT ON COLUMN bank.pay_group_expenses.amount IS 'money: a RECORD of what one member paid for the group; written once, never posted';

CREATE TABLE bank.pay_group_members (
    group_id uuid NOT NULL,
    user_id text NOT NULL,
    handle text,
    ordinal integer NOT NULL,
    added_by text NOT NULL,
    added_at timestamp with time zone DEFAULT now() NOT NULL,
    left_at timestamp with time zone,
    CONSTRAINT pay_group_members_ordinal_ck CHECK ((ordinal >= 0))
);

CREATE TABLE bank.pay_groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    created_by text NOT NULL,
    name text NOT NULL,
    asset_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pay_groups_asset_ck CHECK (((length(btrim(asset_id)) >= 1) AND (length(btrim(asset_id)) <= 16))),
    CONSTRAINT pay_groups_key_ck CHECK (((length(btrim(idempotency_key)) >= 8) AND (length(btrim(idempotency_key)) <= 64))),
    CONSTRAINT pay_groups_name_ck CHECK ((((char_length(name) >= 1) AND (char_length(name) <= 60)) AND (name !~ '[[:cntrl:]]'::text)))
);

CREATE TABLE bank.pay_links (
    link_id text NOT NULL,
    owner_user_id text NOT NULL,
    kind text NOT NULL,
    client_key text NOT NULL,
    asset_id text,
    amount numeric(38,18),
    note text,
    expires_at timestamp with time zone,
    status text DEFAULT 'active'::text NOT NULL,
    claimed_by text,
    claim_transfer_id text,
    claimed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    revoked_at timestamp with time zone,
    CONSTRAINT pay_links_amount_asset_ck CHECK (((amount IS NULL) OR (asset_id IS NOT NULL))),
    CONSTRAINT pay_links_amount_ck CHECK (((amount IS NULL) OR (amount > (0)::numeric))),
    CONSTRAINT pay_links_claim_ck CHECK ((((claimed_by IS NULL) AND (claim_transfer_id IS NULL) AND (claimed_at IS NULL)) OR ((kind = 'one_time'::text) AND (claimed_by IS NOT NULL) AND (claim_transfer_id = ('paylink:'::text || link_id)) AND (claimed_at IS NOT NULL) AND (claimed_by <> owner_user_id)))),
    CONSTRAINT pay_links_id_ck CHECK ((link_id ~ '^[a-z2-7]{20}$'::text)),
    CONSTRAINT pay_links_key_ck CHECK (((length(btrim(client_key)) >= 8) AND (length(btrim(client_key)) <= 64))),
    CONSTRAINT pay_links_kind_ck CHECK ((kind = ANY (ARRAY['personal'::text, 'one_time'::text]))),
    CONSTRAINT pay_links_note_ck CHECK (((note IS NULL) OR (((char_length(note) >= 1) AND (char_length(note) <= 140)) AND (note !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT pay_links_revoked_ck CHECK (((status = 'revoked'::text) = (revoked_at IS NOT NULL))),
    CONSTRAINT pay_links_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'revoked'::text])))
);

COMMENT ON COLUMN bank.pay_links.amount IS 'money: the INSTRUCTION a link fixes for its payer; never summed, nothing is reserved against it, and the send it starts is the record';

CREATE TABLE bank.pay_yourself_moves (
    id uuid NOT NULL,
    user_id text NOT NULL,
    move_key text NOT NULL,
    source text NOT NULL,
    rule_id uuid,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text NOT NULL,
    owner text,
    venue_nonce text,
    window_from timestamp with time zone,
    window_to timestamp with time zone,
    prepared_at timestamp with time zone DEFAULT now() NOT NULL,
    sent_at timestamp with time zone,
    CONSTRAINT pay_yourself_moves_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT pay_yourself_moves_key_ck CHECK (((length(move_key) >= 8) AND (length(move_key) <= 160))),
    CONSTRAINT pay_yourself_moves_sent_ck CHECK (((status = 'sent'::text) = ((venue_nonce IS NOT NULL) AND (sent_at IS NOT NULL)))),
    CONSTRAINT pay_yourself_moves_source_ck CHECK ((source = ANY (ARRAY['manual'::text, 'rule'::text]))),
    CONSTRAINT pay_yourself_moves_status_ck CHECK ((status = ANY (ARRAY['prepared'::text, 'sent'::text])))
);

COMMENT ON COLUMN bank.pay_yourself_moves.amount IS 'money: an INSTRUCTION: one venue withdrawal the person prepared or signed under its move key; the venue and the partner record the money';

CREATE TABLE bank.pay_yourself_rules (
    id uuid NOT NULL,
    user_id text NOT NULL,
    weekday smallint NOT NULL,
    asset_id text NOT NULL,
    cap numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_run_at timestamp with time zone,
    next_run_at timestamp with time zone NOT NULL,
    CONSTRAINT pay_yourself_rules_cap_ck CHECK ((cap > (0)::numeric)),
    CONSTRAINT pay_yourself_rules_weekday_ck CHECK (((weekday >= 1) AND (weekday <= 7)))
);

COMMENT ON COLUMN bank.pay_yourself_rules.cap IS 'money: a POLICY limit the person set: the most one weekly move may prepare';

CREATE TABLE bank.payment_dispute_decision_limits (
    asset_id text NOT NULL,
    solo_max numeric(38,18) NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_dispute_decision_limits_asset_ck CHECK (((length(btrim(asset_id)) >= 1) AND (length(btrim(asset_id)) <= 32))),
    CONSTRAINT payment_dispute_decision_limits_max_ck CHECK ((solo_max > (0)::numeric))
);

COMMENT ON COLUMN bank.payment_dispute_decision_limits.solo_max IS 'money: a RECORD of the owner''s published limit on what one agent decides alone; no money path writes it';

CREATE TABLE bank.payment_dispute_desk_asks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id uuid NOT NULL,
    ask_key text NOT NULL,
    party text NOT NULL,
    question text NOT NULL,
    asked_by text NOT NULL,
    after_seq integer NOT NULL,
    due_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_dispute_desk_asks_agent_ck CHECK ((length(btrim(asked_by)) > 0)),
    CONSTRAINT payment_dispute_desk_asks_due_ck CHECK ((due_at > created_at)),
    CONSTRAINT payment_dispute_desk_asks_key_ck CHECK (((length(btrim(ask_key)) >= 8) AND (length(btrim(ask_key)) <= 64))),
    CONSTRAINT payment_dispute_desk_asks_party_ck CHECK ((party = ANY (ARRAY['sender'::text, 'recipient'::text]))),
    CONSTRAINT payment_dispute_desk_asks_question_ck CHECK ((((char_length(question) >= 1) AND (char_length(question) <= 1000)) AND (question !~ '[[:cntrl:]]'::text))),
    CONSTRAINT payment_dispute_desk_asks_seq_ck CHECK ((after_seq >= 1))
);

CREATE TABLE bank.payment_dispute_desk_decisions (
    dispute_id uuid NOT NULL,
    seq integer NOT NULL,
    kind text NOT NULL,
    agent_id text NOT NULL,
    approver_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_dispute_desk_decisions_agent_ck CHECK ((length(btrim(agent_id)) > 0)),
    CONSTRAINT payment_dispute_desk_decisions_kind_ck CHECK ((kind = ANY (ARRAY['decided'::text, 'final_decision'::text]))),
    CONSTRAINT payment_dispute_desk_decisions_second_ck CHECK (((approver_id IS NULL) OR (approver_id <> agent_id)))
);

CREATE TABLE bank.payment_dispute_desk_terms (
    scope text NOT NULL,
    queue_sla_hours integer NOT NULL,
    info_reply_hours integer NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_dispute_desk_terms_reply_ck CHECK (((info_reply_hours >= 1) AND (info_reply_hours <= 8760))),
    CONSTRAINT payment_dispute_desk_terms_scope_ck CHECK ((scope = 'personal'::text)),
    CONSTRAINT payment_dispute_desk_terms_sla_ck CHECK (((queue_sla_hours >= 1) AND (queue_sla_hours <= 8760)))
);

CREATE TABLE bank.payment_dispute_events (
    dispute_id uuid NOT NULL,
    seq integer NOT NULL,
    kind text NOT NULL,
    actor text NOT NULL,
    body text,
    offer_id uuid,
    event_key text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_dispute_events_actor_ck CHECK ((actor = ANY (ARRAY['sender'::text, 'recipient'::text, 'review'::text]))),
    CONSTRAINT payment_dispute_events_body_ck CHECK (((body IS NULL) OR (((char_length(body) >= 1) AND (char_length(body) <= 2000)) AND (body !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT payment_dispute_events_kind_ck CHECK ((kind = ANY (ARRAY['opened'::text, 'evidence'::text, 'accepted'::text, 'contested'::text, 'offer_made'::text, 'offer_accepted'::text, 'offer_declined'::text, 'escalated'::text, 'withdrawn'::text, 'decided'::text, 'decision_accepted'::text, 'appealed'::text, 'final_decision'::text]))),
    CONSTRAINT payment_dispute_events_seq_ck CHECK ((seq >= 1))
);

CREATE TABLE bank.payment_dispute_offers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id uuid NOT NULL,
    offer_key text NOT NULL,
    amount numeric(38,18) NOT NULL,
    note text,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    answered_at timestamp with time zone,
    CONSTRAINT payment_dispute_offers_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT payment_dispute_offers_answered_ck CHECK (((status = 'pending'::text) = (answered_at IS NULL))),
    CONSTRAINT payment_dispute_offers_key_ck CHECK (((length(btrim(offer_key)) >= 8) AND (length(btrim(offer_key)) <= 64))),
    CONSTRAINT payment_dispute_offers_note_ck CHECK (((note IS NULL) OR (((char_length(note) >= 1) AND (char_length(note) <= 500)) AND (note !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT payment_dispute_offers_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'declined'::text, 'lapsed'::text])))
);

COMMENT ON COLUMN bank.payment_dispute_offers.amount IS 'money: a RECORD of what the recipient offered to settle for; no money path writes it';

CREATE TABLE bank.payment_dispute_terms (
    scope text NOT NULL,
    open_window_days integer NOT NULL,
    response_days integer NOT NULL,
    appeal_days integer NOT NULL,
    reasons text[] NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_dispute_terms_appeal_ck CHECK (((appeal_days >= 1) AND (appeal_days <= 365))),
    CONSTRAINT payment_dispute_terms_reasons_ck CHECK ((((cardinality(reasons) >= 1) AND (cardinality(reasons) <= 5)) AND (reasons <@ ARRAY['not_received'::text, 'not_as_described'::text, 'wrong_amount'::text, 'duplicate'::text, 'other'::text]))),
    CONSTRAINT payment_dispute_terms_response_ck CHECK (((response_days >= 1) AND (response_days <= 365))),
    CONSTRAINT payment_dispute_terms_scope_ck CHECK ((scope = 'personal'::text)),
    CONSTRAINT payment_dispute_terms_window_ck CHECK (((open_window_days >= 1) AND (open_window_days <= 3650)))
);

CREATE TABLE bank.payment_disputes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    transfer_id text NOT NULL,
    sender_user_id text NOT NULL,
    recipient_user_id text NOT NULL,
    sender_handle text,
    recipient_handle text,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    reason text NOT NULL,
    details text NOT NULL,
    route text NOT NULL,
    status text NOT NULL,
    outcome text,
    decision text,
    appealed_by text,
    response_due_at timestamp with time zone NOT NULL,
    appeal_due_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payment_disputes_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT payment_disputes_appeal_ck CHECK ((((appealed_by IS NULL) OR (appealed_by = ANY (ARRAY['sender'::text, 'recipient'::text]))) AND ((status <> 'appealed'::text) OR (appealed_by IS NOT NULL)))),
    CONSTRAINT payment_disputes_decision_ck CHECK ((((decision IS NULL) OR (decision = ANY (ARRAY['sender'::text, 'recipient'::text]))) AND ((status <> ALL (ARRAY['decided'::text, 'appealed'::text])) OR ((decision IS NOT NULL) AND (appeal_due_at IS NOT NULL))))),
    CONSTRAINT payment_disputes_details_ck CHECK ((((char_length(details) >= 1) AND (char_length(details) <= 1000)) AND (details !~ '[[:cntrl:]]'::text))),
    CONSTRAINT payment_disputes_outcome_ck CHECK ((((status = 'closed'::text) = (outcome IS NOT NULL)) AND ((outcome IS NULL) OR (outcome = ANY (ARRAY['withdrawn'::text, 'recipient_accepted'::text, 'settled'::text, 'for_sender'::text, 'for_recipient'::text]))))),
    CONSTRAINT payment_disputes_parties_ck CHECK ((sender_user_id <> recipient_user_id)),
    CONSTRAINT payment_disputes_reason_ck CHECK ((reason = ANY (ARRAY['not_received'::text, 'not_as_described'::text, 'wrong_amount'::text, 'duplicate'::text, 'other'::text]))),
    CONSTRAINT payment_disputes_route_ck CHECK ((route = ANY (ARRAY['recipient'::text, 'review'::text]))),
    CONSTRAINT payment_disputes_status_ck CHECK ((status = ANY (ARRAY['awaiting_response'::text, 'contested'::text, 'claim'::text, 'decided'::text, 'appealed'::text, 'closed'::text])))
);

COMMENT ON COLUMN bank.payment_disputes.amount IS 'money: a RECORD of the disputed payment''s amount, copied once when the case opens; no money path writes it';

CREATE TABLE bank.personal_refund_asks (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    transfer_id text NOT NULL,
    asker_user_id text NOT NULL,
    recipient_user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    note text,
    status text DEFAULT 'open'::text NOT NULL,
    refund_id text,
    decline_note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT personal_refund_asks_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT personal_refund_asks_decided_ck CHECK (((status = 'open'::text) = (decided_at IS NULL))),
    CONSTRAINT personal_refund_asks_decline_note_ck CHECK (((decline_note IS NULL) OR (((char_length(decline_note) >= 1) AND (char_length(decline_note) <= 140)) AND (decline_note !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT personal_refund_asks_key_ck CHECK (((length(btrim(idempotency_key)) >= 8) AND (length(btrim(idempotency_key)) <= 64))),
    CONSTRAINT personal_refund_asks_note_ck CHECK (((note IS NULL) OR (((char_length(note) >= 1) AND (char_length(note) <= 140)) AND (note !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT personal_refund_asks_parties_ck CHECK ((asker_user_id <> recipient_user_id)),
    CONSTRAINT personal_refund_asks_refunded_ck CHECK ((((status = 'refunded'::text) AND (refund_id IS NOT NULL)) OR ((status <> 'refunded'::text) AND (refund_id IS NULL)))),
    CONSTRAINT personal_refund_asks_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'declined'::text, 'cancelled'::text, 'refunded'::text])))
);

CREATE TABLE bank.personal_refunds (
    refund_id text NOT NULL,
    transfer_id text NOT NULL,
    sequence integer NOT NULL,
    from_user_id text NOT NULL,
    from_space_id uuid NOT NULL,
    to_user_id text NOT NULL,
    to_space_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    ask_id uuid,
    note text,
    status text DEFAULT 'reserved'::text NOT NULL,
    ledger_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    posted_at timestamp with time zone,
    CONSTRAINT personal_refunds_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT personal_refunds_id_ck CHECK ((refund_id = ((('refund:'::text || transfer_id) || ':'::text) || (sequence)::text))),
    CONSTRAINT personal_refunds_note_ck CHECK (((note IS NULL) OR (((char_length(note) >= 1) AND (char_length(note) <= 140)) AND (note !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT personal_refunds_parties_ck CHECK ((from_user_id <> to_user_id)),
    CONSTRAINT personal_refunds_posted_tx_ck CHECK ((((status = 'posted'::text) AND (ledger_tx_id IS NOT NULL) AND (posted_at IS NOT NULL)) OR ((status = 'reserved'::text) AND (ledger_tx_id IS NULL) AND (posted_at IS NULL)))),
    CONSTRAINT personal_refunds_sequence_ck CHECK ((sequence >= 1)),
    CONSTRAINT personal_refunds_status_ck CHECK ((status = ANY (ARRAY['reserved'::text, 'posted'::text])))
);

CREATE TABLE bank.personal_request_blocks (
    key text NOT NULL,
    user_id text NOT NULL,
    blocked_user_id text NOT NULL,
    report_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.personal_request_reminds (
    request_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    sequence integer NOT NULL,
    published_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT personal_request_reminds_key_ck CHECK (((length(btrim(idempotency_key)) >= 8) AND (length(btrim(idempotency_key)) <= 64))),
    CONSTRAINT personal_request_reminds_seq_ck CHECK ((sequence >= 2))
);

CREATE TABLE bank.personal_request_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    key text NOT NULL,
    request_id uuid NOT NULL,
    reporter_user_id text NOT NULL,
    reported_user_id text NOT NULL,
    reason text NOT NULL,
    state text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT personal_request_reports_reason_ck CHECK ((reason = ANY (ARRAY['scam'::text, 'spam'::text, 'harassment'::text, 'other'::text]))),
    CONSTRAINT personal_request_reports_state_ck CHECK ((state = ANY (ARRAY['open'::text, 'closed'::text])))
);

CREATE TABLE bank.personal_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    idempotency_key text NOT NULL,
    payee_user_id text NOT NULL,
    payer_user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    note text,
    expires_at timestamp with time zone NOT NULL,
    status text NOT NULL,
    claim_transfer_id text,
    ledger_tx_id text,
    payee_handle text,
    payer_handle text,
    notice_blocker text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT personal_requests_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT personal_requests_key_ck CHECK (((length(btrim(idempotency_key)) >= 8) AND (length(btrim(idempotency_key)) <= 64))),
    CONSTRAINT personal_requests_note_ck CHECK (((note IS NULL) OR (((char_length(note) >= 1) AND (char_length(note) <= 140)) AND (note !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT personal_requests_paid_tx_ck CHECK ((((status = 'paid'::text) AND (ledger_tx_id IS NOT NULL)) OR ((status <> 'paid'::text) AND (ledger_tx_id IS NULL)))),
    CONSTRAINT personal_requests_parties_ck CHECK ((payee_user_id <> payer_user_id)),
    CONSTRAINT personal_requests_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'paid'::text, 'declined'::text, 'cancelled'::text])))
);

COMMENT ON COLUMN bank.personal_requests.amount IS 'money: the amount asked for, an instruction until paid';

CREATE TABLE bank.personal_send_reviews (
    transfer_id text NOT NULL,
    from_user_id text NOT NULL,
    from_space_id uuid NOT NULL,
    to_user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    note text,
    reference text,
    request_id uuid,
    from_handle text,
    to_handle text,
    reason_class text NOT NULL,
    status text DEFAULT 'in_review'::text NOT NULL,
    decided_by text,
    ledger_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT personal_send_reviews_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT personal_send_reviews_decided_ck CHECK ((((status = 'in_review'::text) AND (decided_at IS NULL) AND (decided_by IS NULL) AND (ledger_tx_id IS NULL)) OR ((status = 'releasing'::text) AND (decided_at IS NULL) AND (decided_by IS NOT NULL) AND (ledger_tx_id IS NULL)) OR ((status = 'rejected'::text) AND (decided_at IS NOT NULL) AND (decided_by IS NOT NULL) AND (ledger_tx_id IS NULL)) OR ((status = 'released'::text) AND (decided_at IS NOT NULL) AND (decided_by IS NOT NULL) AND (ledger_tx_id IS NOT NULL)))),
    CONSTRAINT personal_send_reviews_id_ck CHECK (((length(btrim(transfer_id)) >= 8) AND (length(btrim(transfer_id)) <= 64))),
    CONSTRAINT personal_send_reviews_reason_ck CHECK ((reason_class = 'amount_over_review_line'::text)),
    CONSTRAINT personal_send_reviews_status_ck CHECK ((status = ANY (ARRAY['in_review'::text, 'releasing'::text, 'released'::text, 'rejected'::text])))
);

COMMENT ON COLUMN bank.personal_send_reviews.amount IS 'money: the INSTRUCTION of one send held for review; written once, never summed, and nothing is reserved against it';

CREATE TABLE bank.personal_transfer_terms (
    asset_id text NOT NULL,
    per_transfer_limit numeric(38,18) NOT NULL,
    daily_limit numeric(38,18) NOT NULL,
    fee numeric(38,18) NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT personal_transfer_terms_asset_ck CHECK (((length(btrim(asset_id)) >= 1) AND (length(btrim(asset_id)) <= 16))),
    CONSTRAINT personal_transfer_terms_daily_ck CHECK ((daily_limit > (0)::numeric)),
    CONSTRAINT personal_transfer_terms_fee_ck CHECK ((fee >= (0)::numeric)),
    CONSTRAINT personal_transfer_terms_per_ck CHECK ((per_transfer_limit > (0)::numeric))
);

COMMENT ON COLUMN bank.personal_transfer_terms.per_transfer_limit IS 'money: a POLICY ceiling on one send; no money path writes it';

COMMENT ON COLUMN bank.personal_transfer_terms.daily_limit IS 'money: a POLICY ceiling on one UTC day; no money path writes it';

COMMENT ON COLUMN bank.personal_transfer_terms.fee IS 'money: a published POLICY fee, not a collected balance';

CREATE TABLE bank.personal_transfers (
    transfer_id text NOT NULL,
    ledger_tx_id text,
    from_user_id text NOT NULL,
    from_space_id uuid NOT NULL,
    to_user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    note text,
    from_handle text,
    to_handle text,
    request_id uuid,
    status text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reference text,
    posted_at timestamp with time zone,
    announced_at timestamp with time zone,
    partner_move_id text,
    fee numeric(38,18),
    network_fee numeric(38,18),
    CONSTRAINT personal_transfers_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT personal_transfers_id_ck CHECK (((length(btrim(transfer_id)) >= 8) AND (length(btrim(transfer_id)) <= 64))),
    CONSTRAINT personal_transfers_note_ck CHECK (((note IS NULL) OR (((char_length(note) >= 1) AND (char_length(note) <= 140)) AND (note !~ '[[:cntrl:]]'::text)))),
    CONSTRAINT personal_transfers_posted_tx_ck CHECK ((((status = 'posted'::text) AND ((ledger_tx_id IS NOT NULL) <> (partner_move_id IS NOT NULL))) OR ((status = 'reserved'::text) AND (ledger_tx_id IS NULL) AND (partner_move_id IS NULL)))),
    CONSTRAINT personal_transfers_reference_ck CHECK (((reference IS NULL) OR (((char_length(reference) >= 1) AND (char_length(reference) <= 64)) AND (reference !~ '[^ -~]'::text)))),
    CONSTRAINT personal_transfers_status_ck CHECK ((status = ANY (ARRAY['reserved'::text, 'posted'::text])))
);

COMMENT ON COLUMN bank.personal_transfers.amount IS 'money: a RECORD of one completed personal send; written once';

COMMENT ON COLUMN bank.personal_transfers.fee IS 'money: a RECORD of our fee on one personal send, as published when it was sent; written once, never summed';

COMMENT ON COLUMN bank.personal_transfers.network_fee IS 'money: a RECORD of the network fee the moving book stated for one personal send; written once, never summed';

CREATE TABLE bank.rail_payees (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    nickname text NOT NULL,
    country text NOT NULL,
    rail text NOT NULL,
    recipient jsonb NOT NULL,
    destination_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    scam_warning_read_at timestamp with time zone,
    CONSTRAINT rail_payees_rail_ck CHECK ((rail = ANY (ARRAY['ach'::text, 'wire'::text, 'instant'::text, 'sepa'::text, 'proxy'::text])))
);

CREATE TABLE bank.rail_send_intents (
    id uuid NOT NULL,
    user_id text NOT NULL,
    from_space_id uuid NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    rail text NOT NULL,
    recipient jsonb NOT NULL,
    status text NOT NULL,
    refusal_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rail_send_intents_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT rail_send_intents_rail_ck CHECK ((rail = ANY (ARRAY['ach'::text, 'wire'::text, 'instant'::text, 'sepa'::text, 'proxy'::text]))),
    CONSTRAINT rail_send_intents_status_ck CHECK (((status = 'refused'::text) AND (refusal_code IS NOT NULL)))
);

COMMENT ON COLUMN bank.rail_send_intents.amount IS 'money: the amount the customer asked to send over a bank rail on one intent; kept refused, never held or posted from here';

CREATE TABLE bank.ramp_offramps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    kind bank.ramp_kind DEFAULT 'crypto'::bank.ramp_kind NOT NULL,
    rail text NOT NULL,
    destination_ref text NOT NULL,
    client_ref text NOT NULL,
    simulated boolean DEFAULT true NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    hold_ledger_tx_id text,
    settle_ledger_tx_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    release_ledger_tx_id text,
    CONSTRAINT ramp_offramps_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT ramp_offramps_kind_crypto_ck CHECK ((kind = 'crypto'::bank.ramp_kind)),
    CONSTRAINT ramp_offramps_rejected_has_code_ck CHECK (((status <> 'rejected'::bank.loan_event_status) OR (rejection_code IS NOT NULL))),
    CONSTRAINT ramp_offramps_rejected_omits_ledger_tx_ck CHECK (((status <> 'rejected'::bank.loan_event_status) OR ((hold_ledger_tx_id IS NULL) AND (settle_ledger_tx_id IS NULL)))),
    CONSTRAINT ramp_offramps_release_only_when_rejected_ck CHECK (((release_ledger_tx_id IS NULL) OR (status = 'rejected'::bank.loan_event_status))),
    CONSTRAINT ramp_offramps_settled_has_tx_ck CHECK (((status <> 'settled'::bank.loan_event_status) OR ((hold_ledger_tx_id IS NOT NULL) AND (settle_ledger_tx_id IS NOT NULL))))
);

COMMENT ON COLUMN bank.ramp_offramps.amount IS 'money: a RECORD of one off-ramp instruction; written once with hold+settle tx ids';

CREATE TABLE bank.ramp_onramp_quotes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    method text NOT NULL,
    country text NOT NULL,
    pay_amount numeric(38,18) NOT NULL,
    fee numeric(38,18) NOT NULL,
    rate numeric(38,18) NOT NULL,
    pay_currency text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    simulated boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    delivery_estimate text,
    CONSTRAINT ramp_onramp_quotes_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT ramp_onramp_quotes_country_ck CHECK ((country ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT ramp_onramp_quotes_currency_ck CHECK ((pay_currency ~ '^[A-Z]{3,16}$'::text)),
    CONSTRAINT ramp_onramp_quotes_estimate_ck CHECK (((delivery_estimate IS NULL) OR ((length(btrim(delivery_estimate)) >= 1) AND (length(btrim(delivery_estimate)) <= 140)))),
    CONSTRAINT ramp_onramp_quotes_fee_ck CHECK ((fee >= (0)::numeric)),
    CONSTRAINT ramp_onramp_quotes_method_ck CHECK ((method = ANY (ARRAY['card'::text, 'bank_transfer'::text, 'pay_by_bank'::text, 'wallet_pay'::text]))),
    CONSTRAINT ramp_onramp_quotes_pay_ck CHECK ((pay_amount > (0)::numeric)),
    CONSTRAINT ramp_onramp_quotes_rate_ck CHECK ((rate > (0)::numeric)),
    CONSTRAINT ramp_onramp_quotes_simulated_ck CHECK ((simulated = true))
);

COMMENT ON COLUMN bank.ramp_onramp_quotes.amount IS 'money: the crypto AMOUNT the customer asked to buy on one quote; not a balance';

COMMENT ON COLUMN bank.ramp_onramp_quotes.pay_amount IS 'money: the pay amount the rate source published for that quote; written once';

COMMENT ON COLUMN bank.ramp_onramp_quotes.fee IS 'money: the fee the rate source published for that quote; not a tariff this service computed';

COMMENT ON COLUMN bank.ramp_onramp_quotes.rate IS 'money: the rate the source published for that quote; frozen on the row';

CREATE TABLE bank.ramp_onramps (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    kind bank.ramp_kind DEFAULT 'crypto'::bank.ramp_kind NOT NULL,
    rail text NOT NULL,
    rail_ref text NOT NULL,
    simulated boolean DEFAULT true NOT NULL,
    credited_by text NOT NULL,
    status bank.loan_event_status DEFAULT 'pending'::bank.loan_event_status NOT NULL,
    ledger_tx_id text,
    rejection_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT ramp_onramps_amount_positive CHECK ((amount > (0)::numeric)),
    CONSTRAINT ramp_onramps_kind_crypto_ck CHECK ((kind = 'crypto'::bank.ramp_kind)),
    CONSTRAINT ramp_onramps_rejected_has_code_ck CHECK (((status <> 'rejected'::bank.loan_event_status) OR (rejection_code IS NOT NULL))),
    CONSTRAINT ramp_onramps_rejected_omits_ledger_tx_ck CHECK (((status <> 'rejected'::bank.loan_event_status) OR (ledger_tx_id IS NULL))),
    CONSTRAINT ramp_onramps_settled_has_tx_ck CHECK (((status <> 'settled'::bank.loan_event_status) OR (ledger_tx_id IS NOT NULL)))
);

COMMENT ON COLUMN bank.ramp_onramps.amount IS 'money: a RECORD of one on-ramp credit; written once with its ledger tx id';

CREATE TABLE bank.receive_rules (
    user_id text NOT NULL,
    strangers text DEFAULT 'pay_in'::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT receive_rules_strangers_ck CHECK ((strangers = ANY (ARRAY['pay_in'::text, 'hold'::text])))
);

CREATE TABLE bank.received_holds (
    transfer_id text NOT NULL,
    recipient_user_id text NOT NULL,
    payer_user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    reason_class text NOT NULL,
    state text DEFAULT 'placing'::text NOT NULL,
    release_at timestamp with time zone NOT NULL,
    hold_tx_id text,
    outcome_tx_id text,
    decided_by text,
    lapse_reason text,
    attempted_at timestamp with time zone,
    refused_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    placed_at timestamp with time zone,
    decided_at timestamp with time zone,
    CONSTRAINT received_holds_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT received_holds_parties_ck CHECK ((recipient_user_id <> payer_user_id)),
    CONSTRAINT received_holds_reason_ck CHECK ((reason_class = 'stranger'::text)),
    CONSTRAINT received_holds_state_ck CHECK ((state = ANY (ARRAY['placing'::text, 'held'::text, 'releasing'::text, 'released'::text, 'returning'::text, 'returned'::text, 'lapsed'::text]))),
    CONSTRAINT received_holds_steps_ck CHECK ((((state = 'placing'::text) AND (hold_tx_id IS NULL) AND (outcome_tx_id IS NULL) AND (decided_by IS NULL)) OR ((state = 'lapsed'::text) AND (hold_tx_id IS NULL) AND (outcome_tx_id IS NULL) AND (decided_at IS NOT NULL)) OR ((state = 'held'::text) AND (hold_tx_id IS NOT NULL) AND (outcome_tx_id IS NULL) AND (decided_by IS NULL)) OR ((state = ANY (ARRAY['releasing'::text, 'returning'::text])) AND (hold_tx_id IS NOT NULL) AND (outcome_tx_id IS NULL) AND (decided_by IS NOT NULL)) OR ((state = ANY (ARRAY['released'::text, 'returned'::text])) AND (hold_tx_id IS NOT NULL) AND (outcome_tx_id IS NOT NULL) AND (decided_by IS NOT NULL) AND (decided_at IS NOT NULL))))
);

COMMENT ON COLUMN bank.received_holds.amount IS 'money: the INSTRUCTION one hold on received funds was placed for; written once, never summed: the held money is the ledger pot pay:recv:<transferId>';

CREATE TABLE bank.recovery_claims (
    id uuid NOT NULL,
    owner_user_id text NOT NULL,
    heir_user_id text NOT NULL,
    notice_id uuid NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    round integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    executed_at timestamp with time zone,
    CONSTRAINT recovery_claims_executed_ck CHECK (((status = 'executed'::text) = (executed_at IS NOT NULL))),
    CONSTRAINT recovery_claims_heir_ck CHECK ((heir_user_id <> owner_user_id)),
    CONSTRAINT recovery_claims_round_ck CHECK ((round >= 0)),
    CONSTRAINT recovery_claims_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'executed'::text])))
);

CREATE TABLE bank.recovery_sweeps (
    claim_id uuid NOT NULL,
    round integer NOT NULL,
    account_key text NOT NULL,
    from_owner_type text NOT NULL,
    from_owner_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    idempotency_key text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    ledger_tx_id text,
    refusal_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    CONSTRAINT recovery_sweeps_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT recovery_sweeps_owner_type_ck CHECK ((from_owner_type = ANY (ARRAY['user'::text, 'subaccount'::text]))),
    CONSTRAINT recovery_sweeps_settled_ck CHECK ((((status = 'pending'::text) AND (settled_at IS NULL) AND (ledger_tx_id IS NULL) AND (refusal_code IS NULL)) OR ((status = 'posted'::text) AND (settled_at IS NOT NULL) AND (ledger_tx_id IS NOT NULL) AND (refusal_code IS NULL)) OR ((status = 'refused'::text) AND (settled_at IS NOT NULL) AND (ledger_tx_id IS NULL) AND (refusal_code IS NOT NULL)))),
    CONSTRAINT recovery_sweeps_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'posted'::text, 'refused'::text])))
);

COMMENT ON COLUMN bank.recovery_sweeps.amount IS 'money: the PLAN of one recovery sweep round for one account, written before it posts; the ledger holds the balance';

CREATE TABLE bank.reminder_rules (
    user_id text NOT NULL,
    rule_key text NOT NULL,
    lead_hours integer,
    revision integer DEFAULT 1 NOT NULL,
    client_request_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT reminder_rules_key_ck CHECK ((rule_key = ('reminder:'::text || user_id))),
    CONSTRAINT reminder_rules_lead_ck CHECK (((lead_hours IS NULL) OR (lead_hours = ANY (ARRAY[24, 48, 72, 168])))),
    CONSTRAINT reminder_rules_revision_ck CHECK ((revision >= 1))
);

CREATE TABLE bank.salary_credits (
    network_id text NOT NULL,
    user_id text NOT NULL,
    account_details_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    originator_name text NOT NULL,
    holder_name text NOT NULL,
    state text NOT NULL,
    refusal_code text,
    credit_move_id text,
    reversal_move_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    received_at timestamp with time zone,
    reversed_at timestamp with time zone,
    CONSTRAINT salary_credits_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT salary_credits_credited_ck CHECK (((state <> ALL (ARRAY['received'::text, 'reversed'::text])) OR ((credit_move_id IS NOT NULL) AND (received_at IS NOT NULL)))),
    CONSTRAINT salary_credits_network_id_ck CHECK (((length(network_id) >= 1) AND (length(network_id) <= 128))),
    CONSTRAINT salary_credits_returned_ck CHECK (((state <> 'returned'::text) OR ((credit_move_id IS NULL) AND (refusal_code IS NOT NULL)))),
    CONSTRAINT salary_credits_reversed_ck CHECK (((state = 'reversed'::text) = ((reversal_move_id IS NOT NULL) AND (reversed_at IS NOT NULL)))),
    CONSTRAINT salary_credits_state_ck CHECK ((state = ANY (ARRAY['pending'::text, 'received'::text, 'returned'::text, 'reversed'::text])))
);

COMMENT ON COLUMN bank.salary_credits.amount IS 'money: a RECORD of one payroll network credit as the network sent it; the money is the partner move it names';

CREATE TABLE bank.salary_split_legs (
    network_id text NOT NULL,
    "position" smallint NOT NULL,
    space_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    move_id text,
    rejection_code text,
    unsplit_move_id text,
    CONSTRAINT salary_split_legs_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT salary_split_legs_moved_ck CHECK (((status <> ALL (ARRAY['settled'::text, 'unsplit'::text])) OR (move_id IS NOT NULL))),
    CONSTRAINT salary_split_legs_position_ck CHECK ((("position" >= 0) AND ("position" <= 9))),
    CONSTRAINT salary_split_legs_rejected_ck CHECK (((status = 'rejected'::text) = (rejection_code IS NOT NULL))),
    CONSTRAINT salary_split_legs_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'settled'::text, 'rejected'::text, 'unsplit'::text]))),
    CONSTRAINT salary_split_legs_unsplit_ck CHECK (((status = 'unsplit'::text) = (unsplit_move_id IS NOT NULL)))
);

COMMENT ON COLUMN bank.salary_split_legs.amount IS 'money: an INSTRUCTION: one split leg sent to the partner bank under its key, fixed when the credit arrived';

CREATE TABLE bank.schedule_revisions (
    schedule_id uuid NOT NULL,
    revision integer NOT NULL,
    amount numeric(38,18) NOT NULL,
    ends_at timestamp with time zone,
    replaced_by text NOT NULL,
    replaced_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT schedule_revisions_amount_positive_ck CHECK ((amount > (0)::numeric))
);

COMMENT ON COLUMN bank.schedule_revisions.amount IS 'money: a RECORD of one replaced instruction; written once when an edit lands';

CREATE TABLE bank.scheduled_notices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    schedule_id uuid NOT NULL,
    occurrence integer NOT NULL,
    kind text NOT NULL,
    user_id text NOT NULL,
    due_at timestamp with time zone NOT NULL,
    lead_hours integer,
    reason_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_until timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    announced_at timestamp with time zone,
    dropped_at timestamp with time zone,
    CONSTRAINT scheduled_notices_kind_ck CHECK ((kind = ANY (ARRAY['reminder'::text, 'failed'::text]))),
    CONSTRAINT scheduled_notices_shape_ck CHECK ((((kind = 'reminder'::text) AND (lead_hours IS NOT NULL) AND (reason_code IS NULL)) OR ((kind = 'failed'::text) AND (lead_hours IS NULL) AND (reason_code IS NOT NULL))))
);

CREATE TABLE bank.scheduled_transfers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    from_space_id uuid NOT NULL,
    to_space_id uuid NOT NULL,
    amount numeric(38,18) NOT NULL,
    cadence bank.transfer_cadence NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone,
    next_run_at timestamp with time zone NOT NULL,
    status bank.schedule_status DEFAULT 'active'::bank.schedule_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    CONSTRAINT scheduled_transfers_amount_positive_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT scheduled_transfers_distinct_spaces_ck CHECK ((from_space_id <> to_space_id)),
    CONSTRAINT scheduled_transfers_once_no_end_ck CHECK (((cadence <> 'once'::bank.transfer_cadence) OR (ends_at IS NULL))),
    CONSTRAINT scheduled_transfers_revision_ck CHECK ((revision >= 1)),
    CONSTRAINT scheduled_transfers_window_ordered_ck CHECK (((ends_at IS NULL) OR (ends_at > starts_at)))
);

COMMENT ON COLUMN bank.scheduled_transfers.amount IS 'money: the INSTRUCTION; a customer edit replaces it under a new revision, and the run posts the amount it locked';

CREATE TABLE bank.shared_pot_activity (
    id bigint NOT NULL,
    space_id uuid NOT NULL,
    actor_user_id text NOT NULL,
    subject_user_id text,
    kind text NOT NULL,
    role text,
    at timestamp with time zone DEFAULT now() NOT NULL,
    card_id uuid,
    CONSTRAINT shared_pot_activity_kind_ck CHECK ((kind = ANY (ARRAY['invited'::text, 'cancelled'::text, 'joined'::text, 'declined'::text, 'left'::text, 'removed'::text, 'card_linked'::text, 'card_unlinked'::text, 'card_frozen'::text, 'card_unfrozen'::text])))
);

CREATE SEQUENCE bank.shared_pot_activity_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE bank.shared_pot_activity_id_seq OWNED BY bank.shared_pot_activity.id;

CREATE TABLE bank.shared_pot_cards (
    space_id uuid NOT NULL,
    card_id uuid NOT NULL,
    linked_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE bank.shared_pot_invites (
    id uuid NOT NULL,
    space_id uuid NOT NULL,
    inviter_user_id text NOT NULL,
    invitee_user_id text NOT NULL,
    role text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    declined_at timestamp with time zone,
    cancelled_at timestamp with time zone,
    CONSTRAINT shared_pot_invites_answer_ck CHECK ((num_nonnulls(accepted_at, declined_at, cancelled_at) <= 1)),
    CONSTRAINT shared_pot_invites_expiry_ck CHECK ((expires_at > created_at)),
    CONSTRAINT shared_pot_invites_role_ck CHECK ((role = ANY (ARRAY['contributor'::text, 'viewer'::text])))
);

CREATE TABLE bank.shared_pot_members (
    space_id uuid NOT NULL,
    user_id text NOT NULL,
    role text NOT NULL,
    invite_id uuid NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT shared_pot_members_role_ck CHECK ((role = ANY (ARRAY['contributor'::text, 'viewer'::text])))
);

CREATE TABLE bank.spaces (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    kind bank.space_kind DEFAULT 'named'::bank.space_kind NOT NULL,
    name text NOT NULL,
    goal_target numeric(38,18),
    locked_until timestamp with time zone,
    archived_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    removed_at timestamp with time zone,
    unlock_requested_at timestamp with time zone,
    unlocks_at timestamp with time zone,
    CONSTRAINT spaces_early_unlock_ck CHECK ((((unlock_requested_at IS NULL) AND (unlocks_at IS NULL)) OR ((unlock_requested_at IS NOT NULL) AND (unlocks_at IS NOT NULL) AND (locked_until IS NOT NULL) AND (unlocks_at >= unlock_requested_at) AND (unlocks_at <= locked_until)))),
    CONSTRAINT spaces_goal_positive_ck CHECK (((goal_target IS NULL) OR (goal_target > (0)::numeric))),
    CONSTRAINT spaces_name_present_ck CHECK ((length(btrim(name)) > 0)),
    CONSTRAINT spaces_removed_primary_only_ck CHECK (((removed_at IS NULL) OR (kind = 'primary'::bank.space_kind)))
);

COMMENT ON COLUMN bank.spaces.goal_target IS 'money: a savings TARGET the user set — never written by a money path';

CREATE TABLE bank.split_pay_terms (
    asset_id text NOT NULL,
    max_people integer NOT NULL,
    max_amount numeric(38,18) NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT split_pay_terms_amount_ck CHECK ((max_amount > (0)::numeric)),
    CONSTRAINT split_pay_terms_asset_ck CHECK (((length(btrim(asset_id)) >= 1) AND (length(btrim(asset_id)) <= 16))),
    CONSTRAINT split_pay_terms_people_ck CHECK (((max_people >= 2) AND (max_people <= 50)))
);

COMMENT ON COLUMN bank.split_pay_terms.max_amount IS 'money: the owner''s LIMIT on one split bill or group expense; never written by a money path';

CREATE TABLE bank.statement_jobs (
    id uuid NOT NULL,
    user_id text NOT NULL,
    key text NOT NULL,
    report text NOT NULL,
    format text NOT NULL,
    from_at text NOT NULL,
    to_at text NOT NULL,
    asset_id text,
    space_id text,
    state text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    lease_until timestamp with time zone,
    as_of timestamp with time zone NOT NULL,
    filename text,
    content_type text,
    body bytea,
    sha256 text,
    signature text,
    row_count integer,
    error_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT statement_jobs_format_ck CHECK ((format = ANY (ARRAY['csv'::text, 'pdf'::text]))),
    CONSTRAINT statement_jobs_report_ck CHECK ((report = ANY (ARRAY['statement'::text, 'ledger'::text, 'trades'::text]))),
    CONSTRAINT statement_jobs_state_ck CHECK ((state = ANY (ARRAY['queued'::text, 'rendering'::text, 'ready'::text, 'failed'::text]))),
    CONSTRAINT statement_jobs_steps_ck CHECK ((((state = 'queued'::text) AND (body IS NULL) AND (error_code IS NULL)) OR ((state = 'rendering'::text) AND (body IS NULL) AND (error_code IS NULL) AND (lease_until IS NOT NULL)) OR ((state = 'ready'::text) AND (body IS NOT NULL) AND (sha256 IS NOT NULL) AND (signature IS NOT NULL) AND (filename IS NOT NULL) AND (content_type IS NOT NULL) AND (row_count IS NOT NULL) AND (finished_at IS NOT NULL)) OR ((state = 'failed'::text) AND (body IS NULL) AND (error_code IS NOT NULL) AND (finished_at IS NOT NULL))))
);

CREATE TABLE bank.step_up_uses (
    approval_id text NOT NULL,
    user_id text NOT NULL,
    session_id text NOT NULL,
    action_type text NOT NULL,
    payload_hash text NOT NULL,
    operation_key text NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT step_up_uses_approval_not_blank CHECK ((length(btrim(approval_id)) > 0)),
    CONSTRAINT step_up_uses_operation_not_blank CHECK ((length(btrim(operation_key)) > 0)),
    CONSTRAINT step_up_uses_session_not_blank CHECK ((length(btrim(session_id)) > 0)),
    CONSTRAINT step_up_uses_user_not_blank CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE bank.transfer_executions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    schedule_id uuid NOT NULL,
    occurrence integer NOT NULL,
    amount numeric(38,18) NOT NULL,
    status bank.execution_status DEFAULT 'pending'::bank.execution_status NOT NULL,
    ledger_tx_id text,
    rejection_code text,
    attempted_at timestamp with time zone DEFAULT now() NOT NULL,
    settled_at timestamp with time zone,
    partner_move_id text,
    post_attempted_at timestamp with time zone,
    CONSTRAINT transfer_executions_amount_positive_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT transfer_executions_occurrence_non_negative_ck CHECK ((occurrence >= 0)),
    CONSTRAINT transfer_executions_one_movement_ck CHECK (((ledger_tx_id IS NULL) OR (partner_move_id IS NULL))),
    CONSTRAINT transfer_executions_rejected_has_code_ck CHECK (((status <> 'rejected'::bank.execution_status) OR (rejection_code IS NOT NULL))),
    CONSTRAINT transfer_executions_rejected_omits_ledger_tx_ck CHECK (((status <> 'rejected'::bank.execution_status) OR (ledger_tx_id IS NULL))),
    CONSTRAINT transfer_executions_rejected_omits_partner_move_ck CHECK (((status <> 'rejected'::bank.execution_status) OR (partner_move_id IS NULL))),
    CONSTRAINT transfer_executions_settled_has_tx_ck CHECK (((status <> 'settled'::bank.execution_status) OR ((settled_at IS NOT NULL) AND ((ledger_tx_id IS NOT NULL) <> (partner_move_id IS NOT NULL))))),
    CONSTRAINT transfer_executions_skipped_moved_nothing_ck CHECK (((status <> 'skipped'::bank.execution_status) OR ((ledger_tx_id IS NULL) AND (settled_at IS NULL) AND (rejection_code IS NOT NULL))))
);

COMMENT ON COLUMN bank.transfer_executions.amount IS 'money: a RECORD of one completed firing; written once';

CREATE TABLE bank.transfer_messages (
    transfer_id text NOT NULL,
    ledger_tx_id text,
    from_user_id uuid NOT NULL,
    to_user_id uuid NOT NULL,
    note text,
    reference text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT transfer_messages_has_words CHECK (((note IS NOT NULL) OR (reference IS NOT NULL))),
    CONSTRAINT transfer_messages_note_len CHECK (((note IS NULL) OR ((char_length(note) >= 1) AND (char_length(note) <= 140)))),
    CONSTRAINT transfer_messages_reference_len CHECK (((reference IS NULL) OR ((char_length(reference) >= 1) AND (char_length(reference) <= 64))))
);

CREATE TABLE bank.user_withdraw_destinations (
    user_id text NOT NULL,
    kind text NOT NULL,
    ref text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    destination_id uuid DEFAULT gen_random_uuid() NOT NULL,
    label text,
    asset_id text,
    network text,
    tag text,
    origin text DEFAULT 'legacy'::text NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    lookalike_of uuid,
    lookalike_confirmed_at timestamp with time zone,
    approved_at timestamp with time zone,
    approved_by text,
    saved_fam uuid,
    saved_dev uuid,
    CONSTRAINT user_withdraw_destinations_approved_by_ck CHECK (((approved_by IS NULL) OR (approved_by = ANY (ARRAY['link'::text, 'device'::text])))),
    CONSTRAINT user_withdraw_destinations_approved_ck CHECK (((approved_at IS NULL) = (approved_by IS NULL))),
    CONSTRAINT user_withdraw_destinations_book_ck CHECK (((origin = 'legacy'::text) OR ((asset_id IS NOT NULL) AND (network IS NOT NULL)))),
    CONSTRAINT user_withdraw_destinations_kind_not_blank CHECK ((length(btrim(kind)) > 0)),
    CONSTRAINT user_withdraw_destinations_label_ck CHECK (((label IS NULL) OR (((length(btrim(label)) >= 1) AND (length(btrim(label)) <= 64)) AND (label = btrim(label))))),
    CONSTRAINT user_withdraw_destinations_lookalike_ck CHECK (((lookalike_of IS NULL) = (lookalike_confirmed_at IS NULL))),
    CONSTRAINT user_withdraw_destinations_origin_ck CHECK ((origin = ANY (ARRAY['legacy'::text, 'customer'::text]))),
    CONSTRAINT user_withdraw_destinations_ref_not_blank CHECK ((length(btrim(ref)) > 0)),
    CONSTRAINT user_withdraw_destinations_state_ck CHECK ((state = ANY (ARRAY['pending'::text, 'cooling'::text, 'active'::text, 'blocked'::text, 'archived'::text]))),
    CONSTRAINT user_withdraw_destinations_tag_ck CHECK (((tag IS NULL) OR (((length(tag) >= 1) AND (length(tag) <= 64)) AND (tag = btrim(tag)))))
);

CREATE TABLE bank.wallet_ownership_proofs (
    id uuid NOT NULL,
    seq bigint NOT NULL,
    user_id text NOT NULL,
    destination_id uuid NOT NULL,
    address text NOT NULL,
    message text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    verified_at timestamp with time zone,
    valid_until timestamp with time zone,
    signature text,
    CONSTRAINT wallet_ownership_proofs_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'verified'::text]))),
    CONSTRAINT wallet_ownership_proofs_verified_ck CHECK (((status = 'verified'::text) = ((verified_at IS NOT NULL) AND (valid_until IS NOT NULL) AND (signature IS NOT NULL)))),
    CONSTRAINT wallet_ownership_proofs_window_ck CHECK ((expires_at > created_at))
);

ALTER TABLE bank.wallet_ownership_proofs ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME bank.wallet_ownership_proofs_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE bank.withdraw_destination_removals (
    user_id text NOT NULL,
    idempotency_key text NOT NULL,
    destination_id uuid NOT NULL,
    removed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdraw_destination_removals_key_ck CHECK (((length(btrim(idempotency_key)) >= 1) AND (length(btrim(idempotency_key)) <= 128)))
);

ALTER TABLE ONLY bank.card_programme_audit ALTER COLUMN id SET DEFAULT nextval('bank.card_programme_audit_id_seq'::regclass);

ALTER TABLE ONLY bank.loan_product_rate_changes ALTER COLUMN id SET DEFAULT nextval('bank.loan_product_rate_changes_id_seq'::regclass);

ALTER TABLE ONLY bank.shared_pot_activity ALTER COLUMN id SET DEFAULT nextval('bank.shared_pot_activity_id_seq'::regclass);

ALTER TABLE ONLY bank.activity_disputes
    ADD CONSTRAINT activity_disputes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.activity_note_commands
    ADD CONSTRAINT activity_note_commands_pkey PRIMARY KEY (command_id);

ALTER TABLE ONLY bank.activity_notes
    ADD CONSTRAINT activity_notes_pkey PRIMARY KEY (user_id, activity_id);

ALTER TABLE ONLY bank.activity_saved_filters
    ADD CONSTRAINT activity_saved_filters_pkey PRIMARY KEY (user_id, name);

ALTER TABLE ONLY bank.add_money_requests
    ADD CONSTRAINT add_money_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.api_move_quotes
    ADD CONSTRAINT api_move_quotes_pkey PRIMARY KEY (quote_id);

ALTER TABLE ONLY bank.api_moves
    ADD CONSTRAINT api_moves_partner_key_key UNIQUE (partner_key);

ALTER TABLE ONLY bank.api_moves
    ADD CONSTRAINT api_moves_pkey PRIMARY KEY (user_id, dedupe_id);

ALTER TABLE ONLY bank.api_payments
    ADD CONSTRAINT api_payments_key_uq UNIQUE (user_id, idempotency_key);

ALTER TABLE ONLY bank.api_payments
    ADD CONSTRAINT api_payments_partner_key_key UNIQUE (partner_key);

ALTER TABLE ONLY bank.api_payments
    ADD CONSTRAINT api_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.api_transfer_events
    ADD CONSTRAINT api_transfer_events_once_uq UNIQUE (payment_id, version);

ALTER TABLE ONLY bank.api_transfer_events
    ADD CONSTRAINT api_transfer_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY bank.api_webhook_deliveries
    ADD CONSTRAINT api_webhook_deliveries_pkey PRIMARY KEY (event_id, endpoint_id);

ALTER TABLE ONLY bank.api_webhook_endpoints
    ADD CONSTRAINT api_webhook_endpoints_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.asset_pause_history
    ADD CONSTRAINT asset_pause_history_change_key_uq UNIQUE (change_key);

ALTER TABLE ONLY bank.asset_pause_history
    ADD CONSTRAINT asset_pause_history_pkey PRIMARY KEY (asset_id, revision);

ALTER TABLE ONLY bank.asset_pauses
    ADD CONSTRAINT asset_pauses_pkey PRIMARY KEY (asset_id);

ALTER TABLE ONLY bank.auto_invest_rules
    ADD CONSTRAINT auto_invest_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.auto_invest_runs
    ADD CONSTRAINT auto_invest_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.auto_invest_runs
    ADD CONSTRAINT auto_invest_runs_unique_claim UNIQUE (rule_id, client_run_id);

ALTER TABLE ONLY bank.bill_payments
    ADD CONSTRAINT bill_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.bill_payments
    ADD CONSTRAINT bill_payments_user_key_uq UNIQUE (user_id, idempotency_key);

ALTER TABLE ONLY bank.bill_recurring_firings
    ADD CONSTRAINT bill_recurring_firings_pkey PRIMARY KEY (schedule_id, occurrence);

ALTER TABLE ONLY bank.bill_recurring
    ADD CONSTRAINT bill_recurring_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.bill_recurring
    ADD CONSTRAINT bill_recurring_user_key_uq UNIQUE (user_id, idempotency_key);

ALTER TABLE ONLY bank.bill_split_parts
    ADD CONSTRAINT bill_split_parts_pkey PRIMARY KEY (split_id, "position");

ALTER TABLE ONLY bank.bill_split_parts
    ADD CONSTRAINT bill_split_parts_request_uq UNIQUE (request_id);

ALTER TABLE ONLY bank.bill_split_parts
    ADD CONSTRAINT bill_split_parts_user_uq UNIQUE (split_id, user_id);

ALTER TABLE ONLY bank.bill_splits
    ADD CONSTRAINT bill_splits_idem_uq UNIQUE (payee_user_id, idempotency_key);

ALTER TABLE ONLY bank.bill_splits
    ADD CONSTRAINT bill_splits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.bills_pots
    ADD CONSTRAINT bills_pots_pkey PRIMARY KEY (user_id, asset_id);

ALTER TABLE ONLY bank.bills_pots
    ADD CONSTRAINT bills_pots_space_uq UNIQUE (space_id);

ALTER TABLE ONLY bank.budget_alert_notices
    ADD CONSTRAINT budget_alert_notices_pk PRIMARY KEY (user_id, asset_id, category, period);

ALTER TABLE ONLY bank.budgets
    ADD CONSTRAINT budgets_pk PRIMARY KEY (user_id, asset_id, category);

ALTER TABLE ONLY bank.business_accounting_connections
    ADD CONSTRAINT business_accounting_connections_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY bank.business_accounts
    ADD CONSTRAINT business_accounts_id_asset_key UNIQUE (id, asset_id);

ALTER TABLE ONLY bank.business_accounts
    ADD CONSTRAINT business_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_advisors
    ADD CONSTRAINT business_advisors_pkey PRIMARY KEY (account_id, user_id);

ALTER TABLE bank.business_approvals
    ADD CONSTRAINT business_approvals_approved_checker_not_maker CHECK (((status <> 'approved'::bank.business_approval_status) OR (checker_user_id IS NULL) OR (btrim(checker_user_id, ((E' \t\n\r\f'::text || chr(11)) || chr(160))) <> btrim(maker_user_id, ((E' \t\n\r\f'::text || chr(11)) || chr(160)))))) NOT VALID;

ALTER TABLE ONLY bank.business_approvals
    ADD CONSTRAINT business_approvals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_bill_approvals
    ADD CONSTRAINT business_bill_approvals_pkey PRIMARY KEY (bill_id, round, approver_user_id);

ALTER TABLE ONLY bank.business_bill_limits
    ADD CONSTRAINT business_bill_limits_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY bank.business_bill_payments
    ADD CONSTRAINT business_bill_payments_attempt_uq UNIQUE (bill_id, attempt);

ALTER TABLE ONLY bank.business_bill_payments
    ADD CONSTRAINT business_bill_payments_partner_key_key UNIQUE (partner_key);

ALTER TABLE ONLY bank.business_bill_payments
    ADD CONSTRAINT business_bill_payments_partner_move_id_key UNIQUE (partner_move_id);

ALTER TABLE ONLY bank.business_bill_payments
    ADD CONSTRAINT business_bill_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_bill_payments
    ADD CONSTRAINT business_bill_payments_return_key_key UNIQUE (return_key);

ALTER TABLE ONLY bank.business_bill_payments
    ADD CONSTRAINT business_bill_payments_return_move_id_key UNIQUE (return_move_id);

ALTER TABLE ONLY bank.business_bill_splits
    ADD CONSTRAINT business_bill_splits_pkey PRIMARY KEY (payment_id, line);

ALTER TABLE ONLY bank.business_bills
    ADD CONSTRAINT business_bills_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_bulk_approvals
    ADD CONSTRAINT business_bulk_approvals_pkey PRIMARY KEY (run_id, approver_user_id);

ALTER TABLE ONLY bank.business_bulk_issues
    ADD CONSTRAINT business_bulk_issues_pkey PRIMARY KEY (run_id, line);

ALTER TABLE ONLY bank.business_bulk_lines
    ADD CONSTRAINT business_bulk_lines_pkey PRIMARY KEY (run_id, line);

ALTER TABLE ONLY bank.business_bulk_runs
    ADD CONSTRAINT business_bulk_runs_partner_key_key UNIQUE (partner_key);

ALTER TABLE ONLY bank.business_bulk_runs
    ADD CONSTRAINT business_bulk_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_card_limit_requests
    ADD CONSTRAINT business_card_limit_requests_pkey PRIMARY KEY (purchase_id);

ALTER TABLE ONLY bank.business_card_purchases
    ADD CONSTRAINT business_card_purchases_partner_key_key UNIQUE (partner_key);

ALTER TABLE ONLY bank.business_card_purchases
    ADD CONSTRAINT business_card_purchases_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_cards
    ADD CONSTRAINT business_cards_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_coding_rules
    ADD CONSTRAINT business_coding_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_contractor_batch_approvals
    ADD CONSTRAINT business_contractor_batch_approvals_pkey PRIMARY KEY (batch_id, approver_user_id);

ALTER TABLE ONLY bank.business_contractor_batch_lines
    ADD CONSTRAINT business_contractor_batch_lines_pkey PRIMARY KEY (batch_id, invoice_id);

ALTER TABLE ONLY bank.business_contractor_batches
    ADD CONSTRAINT business_contractor_batches_partner_key_key UNIQUE (partner_key);

ALTER TABLE ONLY bank.business_contractor_batches
    ADD CONSTRAINT business_contractor_batches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_contractor_invites
    ADD CONSTRAINT business_contractor_invites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_contractor_invites
    ADD CONSTRAINT business_contractor_invites_token_sha256_key UNIQUE (token_sha256);

ALTER TABLE ONLY bank.business_contractor_invoices
    ADD CONSTRAINT business_contractor_invoices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_contractors
    ADD CONSTRAINT business_contractors_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_control_requests
    ADD CONSTRAINT business_control_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_crypto_payroll_members
    ADD CONSTRAINT business_crypto_payroll_members_pkey PRIMARY KEY (payroll_id, contractor_id);

ALTER TABLE ONLY bank.business_crypto_payroll_runs
    ADD CONSTRAINT business_crypto_payroll_runs_payroll_id_period_key UNIQUE (payroll_id, period);

ALTER TABLE ONLY bank.business_crypto_payroll_runs
    ADD CONSTRAINT business_crypto_payroll_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_crypto_payroll_runs
    ADD CONSTRAINT business_crypto_payroll_runs_run_key_key UNIQUE (run_key);

ALTER TABLE ONLY bank.business_crypto_payrolls
    ADD CONSTRAINT business_crypto_payrolls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_crypto_payslips
    ADD CONSTRAINT business_crypto_payslips_pkey PRIMARY KEY (run_id, contractor_id);

ALTER TABLE ONLY bank.business_custom_roles
    ADD CONSTRAINT business_custom_roles_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_departments
    ADD CONSTRAINT business_departments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_expense_policies
    ADD CONSTRAINT business_expense_policies_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY bank.business_invites
    ADD CONSTRAINT business_invites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_invites
    ADD CONSTRAINT business_invites_token_hash_key UNIQUE (token_hash);

ALTER TABLE ONLY bank.business_line_codes
    ADD CONSTRAINT business_line_codes_pkey PRIMARY KEY (account_id, line_id);

ALTER TABLE ONLY bank.business_member_commands
    ADD CONSTRAINT business_member_commands_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_members
    ADD CONSTRAINT business_members_pkey PRIMARY KEY (account_id, user_id);

ALTER TABLE ONLY bank.business_payment_approvals
    ADD CONSTRAINT business_payment_approvals_pkey PRIMARY KEY (payment_id, approver_user_id);

ALTER TABLE ONLY bank.business_payment_rules
    ADD CONSTRAINT business_payment_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_payments
    ADD CONSTRAINT business_payments_partner_key_key UNIQUE (partner_key);

ALTER TABLE ONLY bank.business_payments
    ADD CONSTRAINT business_payments_partner_move_id_key UNIQUE (partner_move_id);

ALTER TABLE ONLY bank.business_payments
    ADD CONSTRAINT business_payments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_payroll_lines
    ADD CONSTRAINT business_payroll_lines_pkey PRIMARY KEY (payroll_id, to_space_id);

ALTER TABLE ONLY bank.business_payroll_runs
    ADD CONSTRAINT business_payroll_runs_ledger_tx_id_key UNIQUE (ledger_tx_id);

ALTER TABLE ONLY bank.business_payroll_runs
    ADD CONSTRAINT business_payroll_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_payroll_wallet_offers
    ADD CONSTRAINT business_payroll_wallet_offers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_payroll_wallets
    ADD CONSTRAINT business_payroll_wallets_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY bank.business_purchase_receipts
    ADD CONSTRAINT business_purchase_receipts_pkey PRIMARY KEY (purchase_id);

ALTER TABLE ONLY bank.business_receipt_reminders
    ADD CONSTRAINT business_receipt_reminders_pkey PRIMARY KEY (purchase_id);

ALTER TABLE ONLY bank.business_receipts
    ADD CONSTRAINT business_receipts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.business_reimbursements
    ADD CONSTRAINT business_reimbursements_partner_key_key UNIQUE (partner_key);

ALTER TABLE ONLY bank.business_reimbursements
    ADD CONSTRAINT business_reimbursements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_3ds_challenges
    ADD CONSTRAINT card_3ds_challenges_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_address_changes
    ADD CONSTRAINT card_address_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_authorization_traces
    ADD CONSTRAINT card_authorization_traces_pkey PRIMARY KEY (authorization_id);

ALTER TABLE ONLY bank.card_authorizations
    ADD CONSTRAINT card_authorizations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_bulk_batches
    ADD CONSTRAINT card_bulk_batches_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_bulk_cards
    ADD CONSTRAINT card_bulk_cards_card_id_key UNIQUE (card_id);

ALTER TABLE ONLY bank.card_bulk_cards
    ADD CONSTRAINT card_bulk_cards_pkey PRIMARY KEY (batch_id, row_no);

ALTER TABLE ONLY bank.card_cardholders
    ADD CONSTRAINT card_cardholders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_cardholders
    ADD CONSTRAINT card_cardholders_request_key_key UNIQUE (request_key);

ALTER TABLE ONLY bank.card_cashback
    ADD CONSTRAINT card_cashback_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_commands
    ADD CONSTRAINT card_commands_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_controls
    ADD CONSTRAINT card_controls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_conversions
    ADD CONSTRAINT card_conversions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_dispute_events
    ADD CONSTRAINT card_dispute_events_event_key_key UNIQUE (event_key);

ALTER TABLE ONLY bank.card_dispute_events
    ADD CONSTRAINT card_dispute_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_dispute_events
    ADD CONSTRAINT card_dispute_events_seq UNIQUE (dispute_id, sequence);

ALTER TABLE ONLY bank.card_disputes
    ADD CONSTRAINT card_disputes_authorization_id_key UNIQUE (authorization_id);

ALTER TABLE ONLY bank.card_disputes
    ADD CONSTRAINT card_disputes_case_key_key UNIQUE (case_key);

ALTER TABLE ONLY bank.card_disputes
    ADD CONSTRAINT card_disputes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_fraud_reports
    ADD CONSTRAINT card_fraud_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_operator_commands
    ADD CONSTRAINT card_operator_commands_pkey PRIMARY KEY (client_request_id);

ALTER TABLE ONLY bank.card_partner_refunds
    ADD CONSTRAINT card_partner_refunds_pkey PRIMARY KEY (authorization_id);

ALTER TABLE ONLY bank.card_pay_from_orders
    ADD CONSTRAINT card_pay_from_orders_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY bank.card_programme_audit
    ADD CONSTRAINT card_programme_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_programme_funding_requests
    ADD CONSTRAINT card_programme_funding_requests_pkey PRIMARY KEY (client_request_id);

ALTER TABLE ONLY bank.card_programme_rules
    ADD CONSTRAINT card_programme_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_programme_rules
    ADD CONSTRAINT card_programme_rules_rule_key_version_key UNIQUE (rule_key, version);

ALTER TABLE ONLY bank.card_programme_settings
    ADD CONSTRAINT card_programme_settings_pkey PRIMARY KEY (key);

ALTER TABLE ONLY bank.card_programme_staff
    ADD CONSTRAINT card_programme_staff_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY bank.card_reassignments
    ADD CONSTRAINT card_reassignments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_secret_audits
    ADD CONSTRAINT card_secret_audits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_settlements
    ADD CONSTRAINT card_settlements_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_shipments
    ADD CONSTRAINT card_shipments_pkey PRIMARY KEY (card_id);

ALTER TABLE ONLY bank.card_status_events
    ADD CONSTRAINT card_status_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_terms_acceptances
    ADD CONSTRAINT card_terms_acceptances_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.card_wallet_tokens
    ADD CONSTRAINT card_wallet_tokens_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.cards
    ADD CONSTRAINT cards_pkey PRIMARY KEY (id);

ALTER TABLE bank.cards
    ADD CONSTRAINT cards_simulated_true CHECK ((simulated = true)) NOT VALID;

ALTER TABLE ONLY bank.cash_out_requests
    ADD CONSTRAINT cash_out_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.customer_onramps
    ADD CONSTRAINT customer_onramps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.dd_collections
    ADD CONSTRAINT dd_collections_once_uq UNIQUE (mandate_id, collection_id);

ALTER TABLE ONLY bank.dd_collections
    ADD CONSTRAINT dd_collections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.dd_mandates
    ADD CONSTRAINT dd_mandates_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.dd_refund_requests
    ADD CONSTRAINT dd_refund_requests_pkey PRIMARY KEY (collection_row_id);

ALTER TABLE ONLY bank.deposit_addresses
    ADD CONSTRAINT deposit_addresses_pkey PRIMARY KEY (user_id, asset_id, network_id, address_index);

ALTER TABLE ONLY bank.destination_approval_links
    ADD CONSTRAINT destination_approval_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.destination_fraud_list_history
    ADD CONSTRAINT destination_fraud_list_history_change_key_uq UNIQUE (change_key);

ALTER TABLE ONLY bank.destination_fraud_list_history
    ADD CONSTRAINT destination_fraud_list_history_pkey PRIMARY KEY (network, address_key, revision);

ALTER TABLE ONLY bank.destination_fraud_list
    ADD CONSTRAINT destination_fraud_list_pkey PRIMARY KEY (network, address_key);

ALTER TABLE ONLY bank.dormancy_notices
    ADD CONSTRAINT dormancy_notices_pk PRIMARY KEY (user_id, asset_id, debit_date);

ALTER TABLE ONLY bank.earn_pool_status_changes
    ADD CONSTRAINT earn_pool_status_changes_pkey PRIMARY KEY (pool_id, revision);

ALTER TABLE ONLY bank.earn_pools
    ADD CONSTRAINT earn_pools_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.earn_positions
    ADD CONSTRAINT earn_positions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.earn_rate_changes
    ADD CONSTRAINT earn_rate_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.earn_renewals
    ADD CONSTRAINT earn_renewals_pkey PRIMARY KEY (position_id, term);

ALTER TABLE ONLY bank.global_incoming_links
    ADD CONSTRAINT global_incoming_links_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.global_incoming_links
    ADD CONSTRAINT global_incoming_links_reference_uq UNIQUE (reference);

ALTER TABLE ONLY bank.global_quotes
    ADD CONSTRAINT global_quotes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.global_recipients
    ADD CONSTRAINT global_recipients_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.global_recipients
    ADD CONSTRAINT global_recipients_user_key_uq UNIQUE (user_id, idempotency_key);

ALTER TABLE ONLY bank.global_send_holds
    ADD CONSTRAINT global_send_holds_key_uq UNIQUE (hold_key);

ALTER TABLE ONLY bank.global_send_holds
    ADD CONSTRAINT global_send_holds_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.global_sends
    ADD CONSTRAINT global_sends_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.global_sends
    ADD CONSTRAINT global_sends_user_key_uq UNIQUE (user_id, idempotency_key);

ALTER TABLE ONLY bank.income_sorter_legs
    ADD CONSTRAINT income_sorter_legs_pkey PRIMARY KEY (sorter_id, "position");

ALTER TABLE ONLY bank.income_sorter_legs
    ADD CONSTRAINT income_sorter_legs_space_uq UNIQUE (sorter_id, space_id);

ALTER TABLE ONLY bank.income_sorter_run_legs
    ADD CONSTRAINT income_sorter_run_legs_pkey PRIMARY KEY (run_id, "position");

ALTER TABLE ONLY bank.income_sorter_runs
    ADD CONSTRAINT income_sorter_runs_credit_uq UNIQUE (credit_transfer_id);

ALTER TABLE ONLY bank.income_sorter_runs
    ADD CONSTRAINT income_sorter_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.income_sorters
    ADD CONSTRAINT income_sorters_pkey PRIMARY KEY (id);

ALTER TABLE bank.interest_accruals
    ADD CONSTRAINT interest_accruals_consistent_ck CHECK ((((paid_amount = (0)::numeric) AND (recipients = 0) AND (ledger_tx_id IS NULL)) OR ((paid_amount > (0)::numeric) AND (recipients > 0) AND (ledger_tx_id IS NOT NULL)))) NOT VALID;

ALTER TABLE ONLY bank.interest_accruals
    ADD CONSTRAINT interest_accruals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.limit_increase_requests
    ADD CONSTRAINT limit_increase_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.linked_bank_accounts
    ADD CONSTRAINT linked_bank_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.loan_adjustments
    ADD CONSTRAINT loan_adjustments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.loan_collateral_events
    ADD CONSTRAINT loan_collateral_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.loan_interest_accruals
    ADD CONSTRAINT loan_interest_accruals_pkey PRIMARY KEY (id);

ALTER TABLE bank.loan_interest_accruals
    ADD CONSTRAINT loan_interest_non_negative CHECK (((interest_amount >= (0)::numeric) AND (principal_basis >= (0)::numeric) AND ((principal_basis > (0)::numeric) OR (interest_amount = (0)::numeric)))) NOT VALID;

ALTER TABLE ONLY bank.loan_liquidations
    ADD CONSTRAINT loan_liquidations_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.loan_margin_calls
    ADD CONSTRAINT loan_margin_calls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.loan_product_rate_changes
    ADD CONSTRAINT loan_product_rate_changes_approval_id_key UNIQUE (approval_id);

ALTER TABLE ONLY bank.loan_product_rate_changes
    ADD CONSTRAINT loan_product_rate_changes_pkey PRIMARY KEY (id);

ALTER TABLE bank.loan_products
    ADD CONSTRAINT loan_products_bps_bounded CHECK (((apr_bps >= 0) AND (apr_bps <= 1000000) AND (penalty_bps >= 0) AND (penalty_bps <= 10000) AND (max_tranche_bps > 0) AND (max_tranche_bps <= 10000) AND (grace_seconds >= 0))) NOT VALID;

ALTER TABLE bank.loan_products
    ADD CONSTRAINT loan_products_ltv_ordered CHECK (((max_ltv_bps > 0) AND (target_ltv_bps > 0) AND (target_ltv_bps < margin_call_ltv_bps) AND (max_ltv_bps < margin_call_ltv_bps) AND (margin_call_ltv_bps < liquidation_ltv_bps) AND (liquidation_ltv_bps <= insolvency_ltv_bps))) NOT VALID;

ALTER TABLE ONLY bank.loan_products
    ADD CONSTRAINT loan_products_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.loan_repayments
    ADD CONSTRAINT loan_repayments_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.loan_reserve_fundings
    ADD CONSTRAINT loan_reserve_fundings_pkey PRIMARY KEY (funding_id);

ALTER TABLE ONLY bank.loans
    ADD CONSTRAINT loans_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.own_moves
    ADD CONSTRAINT own_moves_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.partner_refusal_counts
    ADD CONSTRAINT partner_refusal_counts_pkey PRIMARY KEY (day, refused_by, cause, kind);

ALTER TABLE ONLY bank.partner_stop_history
    ADD CONSTRAINT partner_stop_history_change_key_uq UNIQUE (change_key);

ALTER TABLE ONLY bank.partner_stop_history
    ADD CONSTRAINT partner_stop_history_pkey PRIMARY KEY (partner_id, revision);

ALTER TABLE ONLY bank.partner_stops
    ADD CONSTRAINT partner_stops_pkey PRIMARY KEY (partner_id);

ALTER TABLE ONLY bank.pay_group_expense_parts
    ADD CONSTRAINT pay_group_expense_parts_pkey PRIMARY KEY (expense_id, "position");

ALTER TABLE ONLY bank.pay_group_expense_parts
    ADD CONSTRAINT pay_group_expense_parts_user_uq UNIQUE (expense_id, user_id);

ALTER TABLE ONLY bank.pay_group_expenses
    ADD CONSTRAINT pay_group_expenses_idem_uq UNIQUE (group_id, idempotency_key);

ALTER TABLE ONLY bank.pay_group_expenses
    ADD CONSTRAINT pay_group_expenses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.pay_group_members
    ADD CONSTRAINT pay_group_members_ordinal_uq UNIQUE (group_id, ordinal);

ALTER TABLE ONLY bank.pay_group_members
    ADD CONSTRAINT pay_group_members_pkey PRIMARY KEY (group_id, user_id);

ALTER TABLE ONLY bank.pay_groups
    ADD CONSTRAINT pay_groups_idem_uq UNIQUE (created_by, idempotency_key);

ALTER TABLE ONLY bank.pay_groups
    ADD CONSTRAINT pay_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.pay_links
    ADD CONSTRAINT pay_links_key_uq UNIQUE (owner_user_id, client_key);

ALTER TABLE ONLY bank.pay_links
    ADD CONSTRAINT pay_links_pkey PRIMARY KEY (link_id);

ALTER TABLE ONLY bank.pay_yourself_moves
    ADD CONSTRAINT pay_yourself_moves_move_key_key UNIQUE (move_key);

ALTER TABLE ONLY bank.pay_yourself_moves
    ADD CONSTRAINT pay_yourself_moves_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.pay_yourself_rules
    ADD CONSTRAINT pay_yourself_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.pay_yourself_rules
    ADD CONSTRAINT pay_yourself_rules_user_id_key UNIQUE (user_id);

ALTER TABLE ONLY bank.payment_dispute_decision_limits
    ADD CONSTRAINT payment_dispute_decision_limits_pkey PRIMARY KEY (asset_id);

ALTER TABLE ONLY bank.payment_dispute_desk_asks
    ADD CONSTRAINT payment_dispute_desk_asks_key_uq UNIQUE (dispute_id, ask_key);

ALTER TABLE ONLY bank.payment_dispute_desk_asks
    ADD CONSTRAINT payment_dispute_desk_asks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.payment_dispute_desk_decisions
    ADD CONSTRAINT payment_dispute_desk_decisions_pkey PRIMARY KEY (dispute_id, seq);

ALTER TABLE ONLY bank.payment_dispute_desk_terms
    ADD CONSTRAINT payment_dispute_desk_terms_pkey PRIMARY KEY (scope);

ALTER TABLE ONLY bank.payment_dispute_events
    ADD CONSTRAINT payment_dispute_events_key_uq UNIQUE (dispute_id, event_key);

ALTER TABLE ONLY bank.payment_dispute_events
    ADD CONSTRAINT payment_dispute_events_pkey PRIMARY KEY (dispute_id, seq);

ALTER TABLE ONLY bank.payment_dispute_offers
    ADD CONSTRAINT payment_dispute_offers_key_uq UNIQUE (dispute_id, offer_key);

ALTER TABLE ONLY bank.payment_dispute_offers
    ADD CONSTRAINT payment_dispute_offers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.payment_dispute_terms
    ADD CONSTRAINT payment_dispute_terms_pkey PRIMARY KEY (scope);

ALTER TABLE ONLY bank.payment_disputes
    ADD CONSTRAINT payment_disputes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.payment_disputes
    ADD CONSTRAINT payment_disputes_transfer_uq UNIQUE (transfer_id);

ALTER TABLE ONLY bank.personal_refund_asks
    ADD CONSTRAINT personal_refund_asks_idem_uq UNIQUE (asker_user_id, idempotency_key);

ALTER TABLE ONLY bank.personal_refund_asks
    ADD CONSTRAINT personal_refund_asks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.personal_refunds
    ADD CONSTRAINT personal_refunds_ask_uq UNIQUE (ask_id);

ALTER TABLE ONLY bank.personal_refunds
    ADD CONSTRAINT personal_refunds_ledger_uq UNIQUE (ledger_tx_id);

ALTER TABLE ONLY bank.personal_refunds
    ADD CONSTRAINT personal_refunds_pkey PRIMARY KEY (refund_id);

ALTER TABLE ONLY bank.personal_refunds
    ADD CONSTRAINT personal_refunds_sequence_uq UNIQUE (transfer_id, sequence);

ALTER TABLE ONLY bank.personal_request_blocks
    ADD CONSTRAINT personal_request_blocks_pair_uq UNIQUE (user_id, blocked_user_id);

ALTER TABLE ONLY bank.personal_request_blocks
    ADD CONSTRAINT personal_request_blocks_pkey PRIMARY KEY (key);

ALTER TABLE ONLY bank.personal_request_reminds
    ADD CONSTRAINT personal_request_reminds_pkey PRIMARY KEY (request_id, idempotency_key);

ALTER TABLE ONLY bank.personal_request_reminds
    ADD CONSTRAINT personal_request_reminds_seq_uq UNIQUE (request_id, sequence);

ALTER TABLE ONLY bank.personal_request_reports
    ADD CONSTRAINT personal_request_reports_key_key UNIQUE (key);

ALTER TABLE ONLY bank.personal_request_reports
    ADD CONSTRAINT personal_request_reports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.personal_request_reports
    ADD CONSTRAINT personal_request_reports_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY bank.personal_requests
    ADD CONSTRAINT personal_requests_idem_uq UNIQUE (payee_user_id, idempotency_key);

ALTER TABLE ONLY bank.personal_requests
    ADD CONSTRAINT personal_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.personal_send_reviews
    ADD CONSTRAINT personal_send_reviews_pkey PRIMARY KEY (transfer_id);

ALTER TABLE ONLY bank.personal_transfer_terms
    ADD CONSTRAINT personal_transfer_terms_pkey PRIMARY KEY (asset_id);

ALTER TABLE ONLY bank.personal_transfers
    ADD CONSTRAINT personal_transfers_ledger_uq UNIQUE (ledger_tx_id);

ALTER TABLE ONLY bank.personal_transfers
    ADD CONSTRAINT personal_transfers_partner_move_uq UNIQUE (partner_move_id);

ALTER TABLE ONLY bank.personal_transfers
    ADD CONSTRAINT personal_transfers_pkey PRIMARY KEY (transfer_id);

ALTER TABLE ONLY bank.personal_transfers
    ADD CONSTRAINT personal_transfers_request_uq UNIQUE (request_id);

ALTER TABLE ONLY bank.rail_payees
    ADD CONSTRAINT rail_payees_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.rail_send_intents
    ADD CONSTRAINT rail_send_intents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.ramp_offramps
    ADD CONSTRAINT ramp_offramps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.ramp_onramp_quotes
    ADD CONSTRAINT ramp_onramp_quotes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.ramp_onramps
    ADD CONSTRAINT ramp_onramps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.receive_rules
    ADD CONSTRAINT receive_rules_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY bank.received_holds
    ADD CONSTRAINT received_holds_pkey PRIMARY KEY (transfer_id);

ALTER TABLE ONLY bank.recovery_claims
    ADD CONSTRAINT recovery_claims_owner_uq UNIQUE (owner_user_id);

ALTER TABLE ONLY bank.recovery_claims
    ADD CONSTRAINT recovery_claims_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.recovery_sweeps
    ADD CONSTRAINT recovery_sweeps_key_uq UNIQUE (idempotency_key);

ALTER TABLE ONLY bank.recovery_sweeps
    ADD CONSTRAINT recovery_sweeps_pkey PRIMARY KEY (claim_id, round, account_key);

ALTER TABLE ONLY bank.reminder_rules
    ADD CONSTRAINT reminder_rules_key_uq UNIQUE (rule_key);

ALTER TABLE ONLY bank.reminder_rules
    ADD CONSTRAINT reminder_rules_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY bank.salary_credits
    ADD CONSTRAINT salary_credits_pkey PRIMARY KEY (network_id);

ALTER TABLE ONLY bank.salary_split_legs
    ADD CONSTRAINT salary_split_legs_pkey PRIMARY KEY (network_id, "position");

ALTER TABLE ONLY bank.schedule_revisions
    ADD CONSTRAINT schedule_revisions_pkey PRIMARY KEY (schedule_id, revision);

ALTER TABLE ONLY bank.scheduled_notices
    ADD CONSTRAINT scheduled_notices_once_uq UNIQUE (schedule_id, occurrence, kind);

ALTER TABLE ONLY bank.scheduled_notices
    ADD CONSTRAINT scheduled_notices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.scheduled_transfers
    ADD CONSTRAINT scheduled_transfers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.shared_pot_activity
    ADD CONSTRAINT shared_pot_activity_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.shared_pot_cards
    ADD CONSTRAINT shared_pot_cards_card_uq UNIQUE (card_id);

ALTER TABLE ONLY bank.shared_pot_cards
    ADD CONSTRAINT shared_pot_cards_pkey PRIMARY KEY (space_id);

ALTER TABLE ONLY bank.shared_pot_invites
    ADD CONSTRAINT shared_pot_invites_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.shared_pot_members
    ADD CONSTRAINT shared_pot_members_pkey PRIMARY KEY (space_id, user_id);

ALTER TABLE ONLY bank.spaces
    ADD CONSTRAINT spaces_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.split_pay_terms
    ADD CONSTRAINT split_pay_terms_pkey PRIMARY KEY (asset_id);

ALTER TABLE ONLY bank.statement_jobs
    ADD CONSTRAINT statement_jobs_key_uq UNIQUE (user_id, key);

ALTER TABLE ONLY bank.statement_jobs
    ADD CONSTRAINT statement_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.step_up_uses
    ADD CONSTRAINT step_up_uses_pkey PRIMARY KEY (approval_id);

ALTER TABLE ONLY bank.transfer_executions
    ADD CONSTRAINT transfer_executions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.transfer_messages
    ADD CONSTRAINT transfer_messages_pkey PRIMARY KEY (transfer_id);

ALTER TABLE ONLY bank.user_withdraw_destinations
    ADD CONSTRAINT user_withdraw_destinations_pkey PRIMARY KEY (destination_id);

ALTER TABLE ONLY bank.wallet_ownership_proofs
    ADD CONSTRAINT wallet_ownership_proofs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY bank.withdraw_destination_removals
    ADD CONSTRAINT withdraw_destination_removals_pkey PRIMARY KEY (user_id, idempotency_key);

CREATE UNIQUE INDEX activity_disputes_user_activity_idx ON bank.activity_disputes USING btree (user_id, activity_id);

CREATE INDEX add_money_requests_user_idx ON bank.add_money_requests USING btree (user_id, created_at DESC);

CREATE INDEX api_move_quotes_user_idx ON bank.api_move_quotes USING btree (user_id, created_at);

CREATE INDEX api_payments_user_idx ON bank.api_payments USING btree (user_id, created_at);

CREATE INDEX api_webhook_deliveries_due_idx ON bank.api_webhook_deliveries USING btree (next_attempt_at) WHERE (state = 'pending'::text);

CREATE INDEX api_webhook_endpoints_user_idx ON bank.api_webhook_endpoints USING btree (user_id, created_at);

CREATE INDEX auto_invest_rules_active_idx ON bank.auto_invest_rules USING btree (status) WHERE (status = 'active'::bank.auto_invest_rule_status);

CREATE UNIQUE INDEX auto_invest_rules_one_active_roundup ON bank.auto_invest_rules USING btree (user_id, asset_id) WHERE ((kind = 'card_roundup'::bank.auto_invest_kind) AND (status = 'active'::bank.auto_invest_rule_status));

CREATE INDEX auto_invest_rules_target_space_idx ON bank.auto_invest_rules USING btree (target_space_id) WHERE (target_space_id IS NOT NULL);

CREATE INDEX auto_invest_rules_user_idx ON bank.auto_invest_rules USING btree (user_id, status);

CREATE INDEX auto_invest_runs_rule_idx ON bank.auto_invest_runs USING btree (rule_id, created_at);

CREATE INDEX bill_payments_user_idx ON bank.bill_payments USING btree (user_id, created_at DESC, id DESC);

CREATE INDEX bill_recurring_due_idx ON bank.bill_recurring USING btree (status, next_run_at);

CREATE INDEX bill_split_parts_user_idx ON bank.bill_split_parts USING btree (user_id);

CREATE UNIQUE INDEX bill_splits_source_uq ON bank.bill_splits USING btree (source_kind, source_id) WHERE (source_kind IS NOT NULL);

CREATE INDEX business_approvals_account_status_idx ON bank.business_approvals USING btree (account_id, status);

CREATE INDEX business_bill_payments_bill_idx ON bank.business_bill_payments USING btree (bill_id, attempt);

CREATE INDEX business_bill_payments_due_idx ON bank.business_bill_payments USING btree (scheduled_for) WHERE (status = 'scheduled'::text);

CREATE UNIQUE INDEX business_bill_vendors_name_uq ON bank.business_bill_vendors USING btree (account_id, lower(name));

CREATE INDEX business_bills_account_idx ON bank.business_bills USING btree (account_id, created_at DESC);

CREATE INDEX business_bulk_runs_account_idx ON bank.business_bulk_runs USING btree (account_id, created_at);

CREATE INDEX business_card_purchases_account_idx ON bank.business_card_purchases USING btree (account_id, created_at);

CREATE INDEX business_cards_account_idx ON bank.business_cards USING btree (account_id, created_at);

CREATE INDEX business_cards_member_idx ON bank.business_cards USING btree (member_user_id);

CREATE INDEX business_coding_rules_account_idx ON bank.business_coding_rules USING btree (account_id, created_at);

CREATE UNIQUE INDEX business_contractor_invoices_number_uq ON bank.business_contractor_invoices USING btree (contractor_id, lower(number));

CREATE INDEX business_contractors_account_idx ON bank.business_contractors USING btree (account_id, created_at);

CREATE INDEX business_control_account_idx ON bank.business_control_requests USING btree (account_id, created_at);

CREATE UNIQUE INDEX business_control_one_pending ON bank.business_control_requests USING btree (account_id, kind) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX business_custom_roles_name_uq ON bank.business_custom_roles USING btree (account_id, lower(name));

CREATE UNIQUE INDEX business_departments_name_uq ON bank.business_departments USING btree (account_id, lower(name));

CREATE INDEX business_invites_account_idx ON bank.business_invites USING btree (account_id, created_at DESC);

CREATE INDEX business_member_commands_account_idx ON bank.business_member_commands USING btree (account_id, created_at);

CREATE INDEX business_members_user_idx ON bank.business_members USING btree (user_id);

CREATE INDEX business_payment_rules_account_idx ON bank.business_payment_rules USING btree (account_id);

CREATE INDEX business_payments_account_idx ON bank.business_payments USING btree (account_id, created_at DESC);

CREATE INDEX business_payroll_runs_account_idx ON bank.business_payroll_runs USING btree (account_id, created_at);

CREATE INDEX business_receipts_account_idx ON bank.business_receipts USING btree (account_id, created_at);

CREATE INDEX business_reimbursements_account_idx ON bank.business_reimbursements USING btree (account_id, created_at);

CREATE UNIQUE INDEX card_3ds_challenges_ref_uq ON bank.card_3ds_challenges USING btree (card_id, challenge_ref);

CREATE UNIQUE INDEX card_address_changes_request_idx ON bank.card_address_changes USING btree (card_id, request_id);

CREATE INDEX card_authorizations_card_idx ON bank.card_authorizations USING btree (card_id, status);

CREATE INDEX card_authorizations_recurring_idx ON bank.card_authorizations USING btree (card_id, decided_at) WHERE recurring;

CREATE UNIQUE INDEX card_authorizations_ref_idx ON bank.card_authorizations USING btree (card_id, authorization_ref);

CREATE INDEX card_cardholders_status_idx ON bank.card_cardholders USING btree (status, created_at);

CREATE UNIQUE INDEX card_cashback_auth_idx ON bank.card_cashback USING btree (authorization_id);

CREATE INDEX card_cashback_status_idx ON bank.card_cashback USING btree (status);

CREATE INDEX card_commands_card_idx ON bank.card_commands USING btree (card_id, created_at);

CREATE UNIQUE INDEX card_controls_live_uq ON bank.card_controls USING btree (card_id, kind, value) WHERE (lifted_at IS NULL);

CREATE UNIQUE INDEX card_conversions_auth_idx ON bank.card_conversions USING btree (authorization_id);

CREATE INDEX card_disputes_state_idx ON bank.card_disputes USING btree (state, created_at);

CREATE UNIQUE INDEX card_fraud_reports_authorization_uq ON bank.card_fraud_reports USING btree (authorization_id);

CREATE UNIQUE INDEX card_programme_rules_one_active ON bank.card_programme_rules USING btree (rule_key) WHERE (state = 'active'::text);

CREATE INDEX card_secret_audits_card_idx ON bank.card_secret_audits USING btree (card_id, created_at);

CREATE INDEX card_settlements_auth_idx ON bank.card_settlements USING btree (authorization_id, status);

CREATE UNIQUE INDEX card_settlements_seq_idx ON bank.card_settlements USING btree (authorization_id, sequence);

CREATE INDEX card_status_events_card_idx ON bank.card_status_events USING btree (card_id, at);

CREATE UNIQUE INDEX card_terms_acceptances_user_version_idx ON bank.card_terms_acceptances USING btree (user_id, terms_version);

CREATE UNIQUE INDEX card_wallet_tokens_card_wallet_uq ON bank.card_wallet_tokens USING btree (card_id, wallet);

CREATE UNIQUE INDEX cards_issuer_ref_idx ON bank.cards USING btree (issuer, issuer_ref);

CREATE INDEX cards_user_status_idx ON bank.cards USING btree (user_id, status);

CREATE UNIQUE INDEX cash_out_requests_partner_move_idx ON bank.cash_out_requests USING btree (partner_move_id) WHERE (partner_move_id IS NOT NULL);

CREATE UNIQUE INDEX cash_out_requests_payout_ref_idx ON bank.cash_out_requests USING btree (payout_rail, payout_ref) WHERE (payout_ref IS NOT NULL);

CREATE INDEX cash_out_requests_processing_idx ON bank.cash_out_requests USING btree (created_at) WHERE (status = 'processing'::text);

CREATE INDEX cash_out_requests_stray_sweep_idx ON bank.cash_out_requests USING btree (COALESCE(stray_checked_at, drive_refused_at)) WHERE ((status = 'refused'::text) AND (custodian IS NOT NULL) AND (partner_back_move_id IS NULL) AND (drive_refused_at IS NOT NULL));

CREATE INDEX cash_out_requests_user_idx ON bank.cash_out_requests USING btree (user_id, created_at DESC);

CREATE INDEX customer_onramps_user_idx ON bank.customer_onramps USING btree (user_id, created_at);

CREATE INDEX dd_collections_due_idx ON bank.dd_collections USING btree (due_at) WHERE (status = ANY (ARRAY['upcoming'::text, 'processing'::text]));

CREATE INDEX dd_collections_user_idx ON bank.dd_collections USING btree (user_id, due_at);

CREATE INDEX dd_mandates_user_idx ON bank.dd_mandates USING btree (user_id, created_at);

CREATE UNIQUE INDEX destination_approval_links_seq_idx ON bank.destination_approval_links USING btree (destination_id, seq);

CREATE UNIQUE INDEX destination_approval_links_token_idx ON bank.destination_approval_links USING btree (token_hash);

CREATE INDEX destination_fraud_list_listed_idx ON bank.destination_fraud_list USING btree (address_key) WHERE listed;

CREATE UNIQUE INDEX dormancy_notices_open_idx ON bank.dormancy_notices USING btree (user_id, asset_id) WHERE (state = 'noticed'::text);

CREATE INDEX earn_pools_asset_status_idx ON bank.earn_pools USING btree (asset_id, status);

CREATE INDEX earn_positions_pool_status_idx ON bank.earn_positions USING btree (pool_id, status);

CREATE INDEX earn_positions_unbonds_at_idx ON bank.earn_positions USING btree (unbonds_at) WHERE ((status = 'active'::bank.position_status) AND (unbonds_at IS NOT NULL));

CREATE INDEX earn_positions_user_status_idx ON bank.earn_positions USING btree (user_id, status);

CREATE UNIQUE INDEX earn_rate_changes_approval_uq ON bank.earn_rate_changes USING btree (approval_id) WHERE (approval_id IS NOT NULL);

CREATE UNIQUE INDEX earn_rate_changes_pool_effective_uq ON bank.earn_rate_changes USING btree (pool_id, effective_at);

CREATE INDEX global_quotes_user_idx ON bank.global_quotes USING btree (user_id, created_at);

CREATE INDEX global_recipients_user_idx ON bank.global_recipients USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX global_send_holds_open_uq ON bank.global_send_holds USING btree (send_id) WHERE (state = ANY (ARRAY['requested'::text, 'under_review'::text]));

CREATE INDEX global_send_holds_queue_idx ON bank.global_send_holds USING btree (created_at DESC, id DESC) WHERE (state <> 'released'::text);

CREATE UNIQUE INDEX global_sends_quote_uq ON bank.global_sends USING btree (quote_id) WHERE ((quote_id IS NOT NULL) AND (status <> ALL (ARRAY['failed'::text, 'cancelled'::text])));

CREATE INDEX global_sends_recall_idx ON bank.global_sends USING btree (recall_requested_at) WHERE (recall_requested_at IS NOT NULL);

CREATE UNIQUE INDEX global_sends_return_ref_uq ON bank.global_sends USING btree (return_ref) WHERE (return_ref IS NOT NULL);

CREATE INDEX global_sends_user_idx ON bank.global_sends USING btree (user_id, created_at DESC, id DESC);

CREATE INDEX income_sorter_run_legs_pending_idx ON bank.income_sorter_run_legs USING btree (run_id) WHERE (status = 'pending'::text);

CREATE INDEX income_sorter_runs_sorter_idx ON bank.income_sorter_runs USING btree (sorter_id, created_at DESC);

CREATE UNIQUE INDEX income_sorters_one_active_uq ON bank.income_sorters USING btree (user_id, asset_id) WHERE (status = 'active'::text);

CREATE INDEX interest_accruals_date_idx ON bank.interest_accruals USING btree (accrual_date);

CREATE INDEX interest_accruals_planned_payouts_idx ON bank.interest_accruals USING gin (planned_payouts jsonb_path_ops);

CREATE UNIQUE INDEX interest_accruals_pool_date_idx ON bank.interest_accruals USING btree (pool_id, accrual_date);

CREATE INDEX limit_increase_requests_granted_idx ON bank.limit_increase_requests USING btree (user_id, asset_id, kind, decided_at DESC) WHERE (status = 'approved'::text);

CREATE UNIQUE INDEX limit_increase_requests_open_uq ON bank.limit_increase_requests USING btree (user_id, asset_id, kind) WHERE (status = 'open'::text);

CREATE UNIQUE INDEX linked_bank_accounts_active_iban_idx ON bank.linked_bank_accounts USING btree (user_id, iban) WHERE (removed_at IS NULL);

CREATE INDEX linked_bank_accounts_user_idx ON bank.linked_bank_accounts USING btree (user_id, created_at);

CREATE UNIQUE INDEX loan_adjustments_approval_idx ON bank.loan_adjustments USING btree (approval_id);

CREATE INDEX loan_adjustments_loan_idx ON bank.loan_adjustments USING btree (loan_id, created_at);

CREATE INDEX loan_collateral_events_loan_idx ON bank.loan_collateral_events USING btree (loan_id, status);

CREATE UNIQUE INDEX loan_collateral_events_seq_idx ON bank.loan_collateral_events USING btree (loan_id, sequence);

CREATE INDEX loan_interest_accruals_date_idx ON bank.loan_interest_accruals USING btree (accrual_date);

CREATE UNIQUE INDEX loan_interest_accruals_day_idx ON bank.loan_interest_accruals USING btree (loan_id, accrual_date);

CREATE INDEX loan_liquidations_loan_idx ON bank.loan_liquidations USING btree (loan_id, status);

CREATE UNIQUE INDEX loan_liquidations_tranche_idx ON bank.loan_liquidations USING btree (loan_id, tranche);

CREATE INDEX loan_margin_calls_open_idx ON bank.loan_margin_calls USING btree (loan_id) WHERE (cleared_at IS NULL);

CREATE UNIQUE INDEX loan_margin_calls_seq_idx ON bank.loan_margin_calls USING btree (loan_id, sequence);

CREATE INDEX loan_product_rate_changes_product_idx ON bank.loan_product_rate_changes USING btree (product_id, id);

CREATE INDEX loan_products_assets_idx ON bank.loan_products USING btree (debt_asset_id, collateral_asset_id, status);

CREATE INDEX loan_repayments_loan_idx ON bank.loan_repayments USING btree (loan_id, status);

CREATE UNIQUE INDEX loan_repayments_seq_idx ON bank.loan_repayments USING btree (loan_id, sequence);

CREATE INDEX loan_reserve_fundings_asset_settled_idx ON bank.loan_reserve_fundings USING btree (debt_asset_id, status);

CREATE INDEX loans_open_idx ON bank.loans USING btree (status) WHERE (status = ANY (ARRAY['active'::bank.loan_status, 'margin_call'::bank.loan_status, 'liquidating'::bank.loan_status]));

CREATE INDEX loans_user_status_idx ON bank.loans USING btree (user_id, status);

CREATE UNIQUE INDEX own_moves_deposit_tx_uq ON bank.own_moves USING btree (deposit_tx) WHERE (deposit_tx IS NOT NULL);

CREATE INDEX own_moves_user_idx ON bank.own_moves USING btree (user_id, created_at);

CREATE INDEX pay_group_members_user_idx ON bank.pay_group_members USING btree (user_id) WHERE (left_at IS NULL);

CREATE UNIQUE INDEX pay_links_one_personal_uq ON bank.pay_links USING btree (owner_user_id) WHERE ((kind = 'personal'::text) AND (status = 'active'::text));

CREATE INDEX pay_links_owner_idx ON bank.pay_links USING btree (owner_user_id, created_at DESC);

CREATE INDEX pay_yourself_moves_user_idx ON bank.pay_yourself_moves USING btree (user_id, prepared_at);

CREATE INDEX payment_dispute_desk_asks_case_idx ON bank.payment_dispute_desk_asks USING btree (dispute_id, created_at);

CREATE UNIQUE INDEX payment_dispute_offers_one_pending_uq ON bank.payment_dispute_offers USING btree (dispute_id) WHERE (status = 'pending'::text);

CREATE INDEX payment_disputes_recipient_idx ON bank.payment_disputes USING btree (recipient_user_id, created_at DESC);

CREATE INDEX payment_disputes_sender_idx ON bank.payment_disputes USING btree (sender_user_id, created_at DESC);

CREATE INDEX personal_refund_asks_asker_idx ON bank.personal_refund_asks USING btree (asker_user_id, created_at DESC);

CREATE UNIQUE INDEX personal_refund_asks_open_uq ON bank.personal_refund_asks USING btree (transfer_id) WHERE (status = 'open'::text);

CREATE INDEX personal_refund_asks_recipient_idx ON bank.personal_refund_asks USING btree (recipient_user_id, created_at DESC);

CREATE INDEX personal_refunds_reserved_idx ON bank.personal_refunds USING btree (created_at) WHERE (status = 'reserved'::text);

CREATE INDEX personal_requests_payee_idx ON bank.personal_requests USING btree (payee_user_id, created_at DESC);

CREATE INDEX personal_requests_payer_idx ON bank.personal_requests USING btree (payer_user_id, created_at DESC);

CREATE INDEX personal_send_reviews_from_idx ON bank.personal_send_reviews USING btree (from_user_id, created_at DESC);

CREATE INDEX personal_send_reviews_open_idx ON bank.personal_send_reviews USING btree (created_at) WHERE (status = ANY (ARRAY['in_review'::text, 'releasing'::text]));

CREATE INDEX personal_transfers_from_day_idx ON bank.personal_transfers USING btree (from_user_id, asset_id, created_at DESC);

CREATE INDEX personal_transfers_group_reference_idx ON bank.personal_transfers USING btree (reference) WHERE (reference ~~ 'group:%'::text);

CREATE INDEX personal_transfers_to_idx ON bank.personal_transfers USING btree (to_user_id);

CREATE INDEX personal_transfers_to_posted_idx ON bank.personal_transfers USING btree (to_user_id, asset_id, posted_at) WHERE (status = 'posted'::text);

CREATE INDEX personal_transfers_unannounced_idx ON bank.personal_transfers USING btree (created_at) WHERE ((status = 'posted'::text) AND (announced_at IS NULL));

CREATE UNIQUE INDEX rail_payees_live_destination_uq ON bank.rail_payees USING btree (user_id, destination_key) WHERE (removed_at IS NULL);

CREATE INDEX rail_payees_user_idx ON bank.rail_payees USING btree (user_id, created_at DESC);

CREATE INDEX rail_send_intents_user_idx ON bank.rail_send_intents USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX ramp_offramps_client_ref_idx ON bank.ramp_offramps USING btree (user_id, client_ref);

CREATE INDEX ramp_offramps_status_idx ON bank.ramp_offramps USING btree (status);

CREATE INDEX ramp_offramps_user_idx ON bank.ramp_offramps USING btree (user_id, created_at);

CREATE INDEX ramp_onramp_quotes_user_idx ON bank.ramp_onramp_quotes USING btree (user_id, created_at);

CREATE UNIQUE INDEX ramp_onramps_rail_ref_idx ON bank.ramp_onramps USING btree (rail, rail_ref);

CREATE INDEX ramp_onramps_status_idx ON bank.ramp_onramps USING btree (status);

CREATE INDEX ramp_onramps_user_idx ON bank.ramp_onramps USING btree (user_id, created_at);

CREATE INDEX received_holds_open_idx ON bank.received_holds USING btree (created_at) WHERE (state = ANY (ARRAY['placing'::text, 'held'::text, 'releasing'::text, 'returning'::text]));

CREATE INDEX received_holds_recipient_idx ON bank.received_holds USING btree (recipient_user_id, created_at DESC);

CREATE INDEX recovery_claims_heir_idx ON bank.recovery_claims USING btree (heir_user_id);

CREATE INDEX recovery_sweeps_pending_idx ON bank.recovery_sweeps USING btree (claim_id) WHERE (status = 'pending'::text);

CREATE INDEX salary_credits_user_idx ON bank.salary_credits USING btree (user_id, created_at DESC);

CREATE INDEX scheduled_notices_owed_idx ON bank.scheduled_notices USING btree (attempts, created_at) WHERE ((announced_at IS NULL) AND (dropped_at IS NULL));

CREATE INDEX scheduled_notices_user_idx ON bank.scheduled_notices USING btree (user_id, created_at);

CREATE INDEX scheduled_transfers_due_idx ON bank.scheduled_transfers USING btree (status, next_run_at);

CREATE INDEX scheduled_transfers_user_idx ON bank.scheduled_transfers USING btree (user_id);

CREATE INDEX shared_pot_activity_space_idx ON bank.shared_pot_activity USING btree (space_id, id);

CREATE INDEX shared_pot_invites_invitee_idx ON bank.shared_pot_invites USING btree (invitee_user_id, created_at);

CREATE INDEX shared_pot_invites_space_idx ON bank.shared_pot_invites USING btree (space_id, created_at);

CREATE INDEX shared_pot_members_user_idx ON bank.shared_pot_members USING btree (user_id);

CREATE UNIQUE INDEX spaces_one_primary_idx ON bank.spaces USING btree (user_id, asset_id) WHERE (kind = 'primary'::bank.space_kind);

CREATE INDEX spaces_user_asset_idx ON bank.spaces USING btree (user_id, asset_id);

CREATE UNIQUE INDEX spaces_user_asset_name_idx ON bank.spaces USING btree (user_id, asset_id, name);

CREATE INDEX statement_jobs_open_idx ON bank.statement_jobs USING btree (created_at) WHERE (state = ANY (ARRAY['queued'::text, 'rendering'::text]));

CREATE INDEX statement_jobs_user_idx ON bank.statement_jobs USING btree (user_id, created_at DESC);

CREATE INDEX step_up_uses_user_idx ON bank.step_up_uses USING btree (user_id, consumed_at);

CREATE UNIQUE INDEX transfer_executions_occurrence_idx ON bank.transfer_executions USING btree (schedule_id, occurrence);

CREATE INDEX transfer_executions_status_idx ON bank.transfer_executions USING btree (status);

CREATE INDEX transfer_messages_tx_idx ON bank.transfer_messages USING btree (ledger_tx_id) WHERE (ledger_tx_id IS NOT NULL);

CREATE UNIQUE INDEX user_withdraw_destinations_book_idx ON bank.user_withdraw_destinations USING btree (user_id, kind, asset_id, network, lower(ref), COALESCE(tag, ''::text)) WHERE (origin = 'customer'::text);

CREATE UNIQUE INDEX user_withdraw_destinations_label_idx ON bank.user_withdraw_destinations USING btree (user_id, lower(label)) WHERE (label IS NOT NULL);

CREATE UNIQUE INDEX user_withdraw_destinations_legacy_idx ON bank.user_withdraw_destinations USING btree (user_id, kind) WHERE (origin = 'legacy'::text);

CREATE INDEX user_withdraw_destinations_user_idx ON bank.user_withdraw_destinations USING btree (user_id);

CREATE INDEX wallet_ownership_proofs_entry_idx ON bank.wallet_ownership_proofs USING btree (user_id, destination_id, status, seq DESC);

CREATE TRIGGER business_approvals_over_threshold_checker_trg BEFORE INSERT OR UPDATE ON bank.business_approvals FOR EACH ROW EXECUTE FUNCTION bank.business_approvals_over_threshold_checker();

CREATE TRIGGER card_dispute_events_append_only BEFORE DELETE OR UPDATE ON bank.card_dispute_events FOR EACH ROW EXECUTE FUNCTION bank.card_dispute_events_append_only();

CREATE TRIGGER card_programme_audit_written_once BEFORE DELETE OR UPDATE ON bank.card_programme_audit FOR EACH ROW EXECUTE FUNCTION bank.card_programme_audit_written_once();

CREATE TRIGGER destination_fraud_list_history_append_only_trg BEFORE DELETE OR UPDATE ON bank.destination_fraud_list_history FOR EACH ROW EXECUTE FUNCTION bank.destination_fraud_list_history_append_only();

CREATE TRIGGER destination_fraud_list_history_no_truncate_trg BEFORE TRUNCATE ON bank.destination_fraud_list_history FOR EACH STATEMENT EXECUTE FUNCTION bank.destination_fraud_list_history_append_only();

CREATE TRIGGER earn_pool_status_changes_append_only_trg BEFORE DELETE OR UPDATE ON bank.earn_pool_status_changes FOR EACH ROW EXECUTE FUNCTION bank.earn_pool_status_changes_append_only();

CREATE TRIGGER earn_rate_changes_append_only_trg BEFORE DELETE OR UPDATE ON bank.earn_rate_changes FOR EACH ROW EXECUTE FUNCTION bank.earn_rate_changes_append_only();

CREATE TRIGGER earn_renewals_append_only_trg BEFORE DELETE OR UPDATE ON bank.earn_renewals FOR EACH ROW EXECUTE FUNCTION bank.earn_renewals_append_only();

CREATE TRIGGER loan_adjustments_append_only_trg BEFORE DELETE OR UPDATE ON bank.loan_adjustments FOR EACH ROW EXECUTE FUNCTION bank.loan_interest_rows_append_only();

CREATE TRIGGER loan_interest_accruals_append_only_trg BEFORE DELETE OR UPDATE ON bank.loan_interest_accruals FOR EACH ROW EXECUTE FUNCTION bank.loan_interest_rows_append_only();

CREATE TRIGGER loan_product_rate_changes_append_only_trg BEFORE DELETE OR UPDATE ON bank.loan_product_rate_changes FOR EACH ROW EXECUTE FUNCTION bank.loan_product_rate_changes_append_only();

CREATE TRIGGER loans_opening_collateral_write_once_trg BEFORE UPDATE ON bank.loans FOR EACH ROW EXECUTE FUNCTION bank.loans_opening_collateral_write_once();

ALTER TABLE ONLY bank.add_money_requests
    ADD CONSTRAINT add_money_requests_onramp_id_fkey FOREIGN KEY (onramp_id) REFERENCES bank.customer_onramps(id);

ALTER TABLE ONLY bank.add_money_requests
    ADD CONSTRAINT add_money_requests_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES bank.ramp_onramp_quotes(id);

ALTER TABLE ONLY bank.api_move_quotes
    ADD CONSTRAINT api_move_quotes_from_space_id_fkey FOREIGN KEY (from_space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.api_move_quotes
    ADD CONSTRAINT api_move_quotes_to_space_id_fkey FOREIGN KEY (to_space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.api_moves
    ADD CONSTRAINT api_moves_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES bank.api_move_quotes(quote_id);

ALTER TABLE ONLY bank.api_payments
    ADD CONSTRAINT api_payments_from_space_id_fkey FOREIGN KEY (from_space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.api_transfer_events
    ADD CONSTRAINT api_transfer_events_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES bank.api_payments(id);

ALTER TABLE ONLY bank.api_webhook_deliveries
    ADD CONSTRAINT api_webhook_deliveries_endpoint_id_fkey FOREIGN KEY (endpoint_id) REFERENCES bank.api_webhook_endpoints(id);

ALTER TABLE ONLY bank.api_webhook_deliveries
    ADD CONSTRAINT api_webhook_deliveries_event_id_fkey FOREIGN KEY (event_id) REFERENCES bank.api_transfer_events(event_id);

ALTER TABLE ONLY bank.auto_invest_rules
    ADD CONSTRAINT auto_invest_rules_target_space_id_fkey FOREIGN KEY (target_space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.auto_invest_runs
    ADD CONSTRAINT auto_invest_runs_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES bank.auto_invest_rules(id);

ALTER TABLE ONLY bank.bill_recurring_firings
    ADD CONSTRAINT bill_recurring_firings_schedule_id_fkey FOREIGN KEY (schedule_id) REFERENCES bank.bill_recurring(id);

ALTER TABLE ONLY bank.bill_split_parts
    ADD CONSTRAINT bill_split_parts_request_id_fkey FOREIGN KEY (request_id) REFERENCES bank.personal_requests(id);

ALTER TABLE ONLY bank.bill_split_parts
    ADD CONSTRAINT bill_split_parts_split_id_fkey FOREIGN KEY (split_id) REFERENCES bank.bill_splits(id);

ALTER TABLE ONLY bank.bills_pots
    ADD CONSTRAINT bills_pots_space_id_fkey FOREIGN KEY (space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.business_accounting_connections
    ADD CONSTRAINT business_accounting_connections_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_advisors
    ADD CONSTRAINT business_advisors_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_approvals
    ADD CONSTRAINT business_approvals_account_asset_fk FOREIGN KEY (account_id, asset_id) REFERENCES bank.business_accounts(id, asset_id);

ALTER TABLE ONLY bank.business_approvals
    ADD CONSTRAINT business_approvals_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_bill_approvals
    ADD CONSTRAINT business_bill_approvals_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES bank.business_bills(id);

ALTER TABLE ONLY bank.business_bill_limits
    ADD CONSTRAINT business_bill_limits_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_bill_payments
    ADD CONSTRAINT business_bill_payments_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_bill_payments
    ADD CONSTRAINT business_bill_payments_bill_id_fkey FOREIGN KEY (bill_id) REFERENCES bank.business_bills(id);

ALTER TABLE ONLY bank.business_bill_splits
    ADD CONSTRAINT business_bill_splits_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES bank.business_bill_payments(id);

ALTER TABLE ONLY bank.business_bill_vendors
    ADD CONSTRAINT business_bill_vendors_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_bills
    ADD CONSTRAINT business_bills_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_bills
    ADD CONSTRAINT business_bills_duplicate_of_fkey FOREIGN KEY (duplicate_of) REFERENCES bank.business_bills(id);

ALTER TABLE ONLY bank.business_bills
    ADD CONSTRAINT business_bills_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES bank.business_payment_rules(id);

ALTER TABLE ONLY bank.business_bulk_approvals
    ADD CONSTRAINT business_bulk_approvals_run_id_fkey FOREIGN KEY (run_id) REFERENCES bank.business_bulk_runs(id);

ALTER TABLE ONLY bank.business_bulk_issues
    ADD CONSTRAINT business_bulk_issues_run_id_fkey FOREIGN KEY (run_id) REFERENCES bank.business_bulk_runs(id);

ALTER TABLE ONLY bank.business_bulk_lines
    ADD CONSTRAINT business_bulk_lines_run_id_fkey FOREIGN KEY (run_id) REFERENCES bank.business_bulk_runs(id);

ALTER TABLE ONLY bank.business_bulk_runs
    ADD CONSTRAINT business_bulk_runs_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_card_limit_requests
    ADD CONSTRAINT business_card_limit_requests_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_card_limit_requests
    ADD CONSTRAINT business_card_limit_requests_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.business_cards(id);

ALTER TABLE ONLY bank.business_card_limit_requests
    ADD CONSTRAINT business_card_limit_requests_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES bank.business_card_purchases(id);

ALTER TABLE ONLY bank.business_card_purchases
    ADD CONSTRAINT business_card_purchases_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_card_purchases
    ADD CONSTRAINT business_card_purchases_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.business_cards(id);

ALTER TABLE ONLY bank.business_cards
    ADD CONSTRAINT business_cards_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_coding_rules
    ADD CONSTRAINT business_coding_rules_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_contractor_batch_approvals
    ADD CONSTRAINT business_contractor_batch_approvals_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES bank.business_contractor_batches(id);

ALTER TABLE ONLY bank.business_contractor_batch_lines
    ADD CONSTRAINT business_contractor_batch_lines_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES bank.business_contractor_batches(id);

ALTER TABLE ONLY bank.business_contractor_batch_lines
    ADD CONSTRAINT business_contractor_batch_lines_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES bank.business_contractor_invoices(id);

ALTER TABLE ONLY bank.business_contractor_batches
    ADD CONSTRAINT business_contractor_batches_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_contractor_batches
    ADD CONSTRAINT business_contractor_batches_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES bank.business_payment_rules(id);

ALTER TABLE ONLY bank.business_contractor_invites
    ADD CONSTRAINT business_contractor_invites_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_contractor_invites
    ADD CONSTRAINT business_contractor_invites_contractor_id_fkey FOREIGN KEY (contractor_id) REFERENCES bank.business_contractors(id);

ALTER TABLE ONLY bank.business_contractor_invoices
    ADD CONSTRAINT business_contractor_invoices_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_contractor_invoices
    ADD CONSTRAINT business_contractor_invoices_contractor_id_fkey FOREIGN KEY (contractor_id) REFERENCES bank.business_contractors(id);

ALTER TABLE ONLY bank.business_contractors
    ADD CONSTRAINT business_contractors_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_control_requests
    ADD CONSTRAINT business_control_requests_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_crypto_payroll_members
    ADD CONSTRAINT business_crypto_payroll_members_contractor_id_fkey FOREIGN KEY (contractor_id) REFERENCES bank.business_contractors(id);

ALTER TABLE ONLY bank.business_crypto_payroll_members
    ADD CONSTRAINT business_crypto_payroll_members_payroll_id_fkey FOREIGN KEY (payroll_id) REFERENCES bank.business_crypto_payrolls(id);

ALTER TABLE ONLY bank.business_crypto_payroll_runs
    ADD CONSTRAINT business_crypto_payroll_runs_payroll_id_fkey FOREIGN KEY (payroll_id) REFERENCES bank.business_crypto_payrolls(id);

ALTER TABLE ONLY bank.business_crypto_payrolls
    ADD CONSTRAINT business_crypto_payrolls_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_crypto_payslips
    ADD CONSTRAINT business_crypto_payslips_contractor_id_fkey FOREIGN KEY (contractor_id) REFERENCES bank.business_contractors(id);

ALTER TABLE ONLY bank.business_crypto_payslips
    ADD CONSTRAINT business_crypto_payslips_run_id_fkey FOREIGN KEY (run_id) REFERENCES bank.business_crypto_payroll_runs(id);

ALTER TABLE ONLY bank.business_custom_roles
    ADD CONSTRAINT business_custom_roles_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_departments
    ADD CONSTRAINT business_departments_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_expense_policies
    ADD CONSTRAINT business_expense_policies_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_invites
    ADD CONSTRAINT business_invites_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_invites
    ADD CONSTRAINT business_invites_custom_role_id_fkey FOREIGN KEY (custom_role_id) REFERENCES bank.business_custom_roles(id);

ALTER TABLE ONLY bank.business_line_codes
    ADD CONSTRAINT business_line_codes_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_line_codes
    ADD CONSTRAINT business_line_codes_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES bank.business_coding_rules(id);

ALTER TABLE ONLY bank.business_member_commands
    ADD CONSTRAINT business_member_commands_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_members
    ADD CONSTRAINT business_members_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_members
    ADD CONSTRAINT business_members_custom_role_id_fkey FOREIGN KEY (custom_role_id) REFERENCES bank.business_custom_roles(id);

ALTER TABLE ONLY bank.business_members
    ADD CONSTRAINT business_members_department_id_fkey FOREIGN KEY (department_id) REFERENCES bank.business_departments(id);

ALTER TABLE ONLY bank.business_payment_approvals
    ADD CONSTRAINT business_payment_approvals_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES bank.business_payments(id);

ALTER TABLE ONLY bank.business_payment_rules
    ADD CONSTRAINT business_payment_rules_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_payments
    ADD CONSTRAINT business_payments_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_payments
    ADD CONSTRAINT business_payments_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES bank.business_payment_rules(id);

ALTER TABLE ONLY bank.business_payroll_lines
    ADD CONSTRAINT business_payroll_lines_payroll_id_fkey FOREIGN KEY (payroll_id) REFERENCES bank.business_payroll_runs(id);

ALTER TABLE ONLY bank.business_payroll_runs
    ADD CONSTRAINT business_payroll_runs_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_payroll_wallet_offers
    ADD CONSTRAINT business_payroll_wallet_offers_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_payroll_wallets
    ADD CONSTRAINT business_payroll_wallets_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_payroll_wallets
    ADD CONSTRAINT business_payroll_wallets_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES bank.business_payroll_wallet_offers(id);

ALTER TABLE ONLY bank.business_purchase_receipts
    ADD CONSTRAINT business_purchase_receipts_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES bank.business_card_purchases(id);

ALTER TABLE ONLY bank.business_purchase_receipts
    ADD CONSTRAINT business_purchase_receipts_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES bank.business_receipts(id);

ALTER TABLE ONLY bank.business_receipt_reminders
    ADD CONSTRAINT business_receipt_reminders_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_receipt_reminders
    ADD CONSTRAINT business_receipt_reminders_purchase_id_fkey FOREIGN KEY (purchase_id) REFERENCES bank.business_card_purchases(id);

ALTER TABLE ONLY bank.business_receipts
    ADD CONSTRAINT business_receipts_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_reimbursements
    ADD CONSTRAINT business_reimbursements_account_id_fkey FOREIGN KEY (account_id) REFERENCES bank.business_accounts(id);

ALTER TABLE ONLY bank.business_reimbursements
    ADD CONSTRAINT business_reimbursements_receipt_id_fkey FOREIGN KEY (receipt_id) REFERENCES bank.business_receipts(id);

ALTER TABLE ONLY bank.card_3ds_challenges
    ADD CONSTRAINT card_3ds_challenges_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_address_changes
    ADD CONSTRAINT card_address_changes_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_authorization_traces
    ADD CONSTRAINT card_authorization_traces_authorization_id_fkey FOREIGN KEY (authorization_id) REFERENCES bank.card_authorizations(id);

ALTER TABLE ONLY bank.card_authorizations
    ADD CONSTRAINT card_authorizations_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_bulk_cards
    ADD CONSTRAINT card_bulk_cards_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES bank.card_bulk_batches(id);

ALTER TABLE ONLY bank.card_bulk_cards
    ADD CONSTRAINT card_bulk_cards_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_bulk_cards
    ADD CONSTRAINT card_bulk_cards_cardholder_id_fkey FOREIGN KEY (cardholder_id) REFERENCES bank.card_cardholders(id);

ALTER TABLE ONLY bank.card_cashback
    ADD CONSTRAINT card_cashback_authorization_id_fkey FOREIGN KEY (authorization_id) REFERENCES bank.card_authorizations(id);

ALTER TABLE ONLY bank.card_commands
    ADD CONSTRAINT card_commands_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_controls
    ADD CONSTRAINT card_controls_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_conversions
    ADD CONSTRAINT card_conversions_authorization_id_fkey FOREIGN KEY (authorization_id) REFERENCES bank.card_authorizations(id);

ALTER TABLE ONLY bank.card_dispute_events
    ADD CONSTRAINT card_dispute_events_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES bank.card_disputes(id);

ALTER TABLE ONLY bank.card_disputes
    ADD CONSTRAINT card_disputes_authorization_id_fkey FOREIGN KEY (authorization_id) REFERENCES bank.card_authorizations(id);

ALTER TABLE ONLY bank.card_disputes
    ADD CONSTRAINT card_disputes_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_fraud_reports
    ADD CONSTRAINT card_fraud_reports_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_operator_commands
    ADD CONSTRAINT card_operator_commands_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_partner_refunds
    ADD CONSTRAINT card_partner_refunds_authorization_id_fkey FOREIGN KEY (authorization_id) REFERENCES bank.card_authorizations(id);

ALTER TABLE ONLY bank.card_reassignments
    ADD CONSTRAINT card_reassignments_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_reassignments
    ADD CONSTRAINT card_reassignments_to_cardholder_id_fkey FOREIGN KEY (to_cardholder_id) REFERENCES bank.card_cardholders(id);

ALTER TABLE ONLY bank.card_secret_audits
    ADD CONSTRAINT card_secret_audits_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_settlements
    ADD CONSTRAINT card_settlements_authorization_id_fkey FOREIGN KEY (authorization_id) REFERENCES bank.card_authorizations(id);

ALTER TABLE ONLY bank.card_shipments
    ADD CONSTRAINT card_shipments_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_status_events
    ADD CONSTRAINT card_status_events_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.card_wallet_tokens
    ADD CONSTRAINT card_wallet_tokens_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.cards
    ADD CONSTRAINT cards_replaced_by_card_fk FOREIGN KEY (replaced_by_card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.cards
    ADD CONSTRAINT cards_replaces_card_fk FOREIGN KEY (replaces_card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.cash_out_requests
    ADD CONSTRAINT cash_out_requests_linked_account_id_fkey FOREIGN KEY (linked_account_id) REFERENCES bank.linked_bank_accounts(id);

ALTER TABLE ONLY bank.customer_onramps
    ADD CONSTRAINT customer_onramps_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES bank.ramp_onramp_quotes(id);

ALTER TABLE ONLY bank.dd_collections
    ADD CONSTRAINT dd_collections_mandate_id_fkey FOREIGN KEY (mandate_id) REFERENCES bank.dd_mandates(id);

ALTER TABLE ONLY bank.dd_refund_requests
    ADD CONSTRAINT dd_refund_requests_collection_row_id_fkey FOREIGN KEY (collection_row_id) REFERENCES bank.dd_collections(id);

ALTER TABLE ONLY bank.earn_pool_status_changes
    ADD CONSTRAINT earn_pool_status_changes_pool_id_fkey FOREIGN KEY (pool_id) REFERENCES bank.earn_pools(id);

ALTER TABLE ONLY bank.earn_positions
    ADD CONSTRAINT earn_positions_pool_id_fkey FOREIGN KEY (pool_id) REFERENCES bank.earn_pools(id);

ALTER TABLE ONLY bank.earn_rate_changes
    ADD CONSTRAINT earn_rate_changes_pool_id_fkey FOREIGN KEY (pool_id) REFERENCES bank.earn_pools(id);

ALTER TABLE ONLY bank.earn_renewals
    ADD CONSTRAINT earn_renewals_position_id_fkey FOREIGN KEY (position_id) REFERENCES bank.earn_positions(id);

ALTER TABLE ONLY bank.global_incoming_links
    ADD CONSTRAINT global_incoming_links_send_id_fkey FOREIGN KEY (send_id) REFERENCES bank.global_sends(id);

ALTER TABLE ONLY bank.global_send_holds
    ADD CONSTRAINT global_send_holds_send_id_fkey FOREIGN KEY (send_id) REFERENCES bank.global_sends(id);

ALTER TABLE ONLY bank.global_sends
    ADD CONSTRAINT global_sends_quote_id_fkey FOREIGN KEY (quote_id) REFERENCES bank.global_quotes(id);

ALTER TABLE ONLY bank.income_sorter_legs
    ADD CONSTRAINT income_sorter_legs_sorter_id_fkey FOREIGN KEY (sorter_id) REFERENCES bank.income_sorters(id);

ALTER TABLE ONLY bank.income_sorter_legs
    ADD CONSTRAINT income_sorter_legs_space_id_fkey FOREIGN KEY (space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.income_sorter_run_legs
    ADD CONSTRAINT income_sorter_run_legs_run_id_fkey FOREIGN KEY (run_id) REFERENCES bank.income_sorter_runs(id);

ALTER TABLE ONLY bank.income_sorter_run_legs
    ADD CONSTRAINT income_sorter_run_legs_space_id_fkey FOREIGN KEY (space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.income_sorter_runs
    ADD CONSTRAINT income_sorter_runs_credit_transfer_id_fkey FOREIGN KEY (credit_transfer_id) REFERENCES bank.personal_transfers(transfer_id);

ALTER TABLE ONLY bank.income_sorter_runs
    ADD CONSTRAINT income_sorter_runs_sorter_id_fkey FOREIGN KEY (sorter_id) REFERENCES bank.income_sorters(id);

ALTER TABLE ONLY bank.interest_accruals
    ADD CONSTRAINT interest_accruals_pool_id_fkey FOREIGN KEY (pool_id) REFERENCES bank.earn_pools(id);

ALTER TABLE ONLY bank.loan_adjustments
    ADD CONSTRAINT loan_adjustments_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES bank.loans(id);

ALTER TABLE ONLY bank.loan_collateral_events
    ADD CONSTRAINT loan_collateral_events_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES bank.loans(id);

ALTER TABLE ONLY bank.loan_interest_accruals
    ADD CONSTRAINT loan_interest_accruals_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES bank.loans(id);

ALTER TABLE ONLY bank.loan_liquidations
    ADD CONSTRAINT loan_liquidations_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES bank.loans(id);

ALTER TABLE ONLY bank.loan_margin_calls
    ADD CONSTRAINT loan_margin_calls_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES bank.loans(id);

ALTER TABLE ONLY bank.loan_product_rate_changes
    ADD CONSTRAINT loan_product_rate_changes_product_id_fkey FOREIGN KEY (product_id) REFERENCES bank.loan_products(id);

ALTER TABLE ONLY bank.loan_repayments
    ADD CONSTRAINT loan_repayments_loan_id_fkey FOREIGN KEY (loan_id) REFERENCES bank.loans(id);

ALTER TABLE ONLY bank.loans
    ADD CONSTRAINT loans_product_id_fkey FOREIGN KEY (product_id) REFERENCES bank.loan_products(id);

ALTER TABLE ONLY bank.pay_group_expense_parts
    ADD CONSTRAINT pay_group_expense_parts_expense_id_fkey FOREIGN KEY (expense_id) REFERENCES bank.pay_group_expenses(id);

ALTER TABLE ONLY bank.pay_group_expenses
    ADD CONSTRAINT pay_group_expenses_group_id_fkey FOREIGN KEY (group_id) REFERENCES bank.pay_groups(id);

ALTER TABLE ONLY bank.pay_group_members
    ADD CONSTRAINT pay_group_members_group_id_fkey FOREIGN KEY (group_id) REFERENCES bank.pay_groups(id);

ALTER TABLE ONLY bank.payment_dispute_desk_asks
    ADD CONSTRAINT payment_dispute_desk_asks_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES bank.payment_disputes(id);

ALTER TABLE ONLY bank.payment_dispute_desk_decisions
    ADD CONSTRAINT payment_dispute_desk_decisions_event_fk FOREIGN KEY (dispute_id, seq) REFERENCES bank.payment_dispute_events(dispute_id, seq);

ALTER TABLE ONLY bank.payment_dispute_events
    ADD CONSTRAINT payment_dispute_events_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES bank.payment_disputes(id);

ALTER TABLE ONLY bank.payment_dispute_events
    ADD CONSTRAINT payment_dispute_events_offer_id_fkey FOREIGN KEY (offer_id) REFERENCES bank.payment_dispute_offers(id);

ALTER TABLE ONLY bank.payment_dispute_offers
    ADD CONSTRAINT payment_dispute_offers_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES bank.payment_disputes(id);

ALTER TABLE ONLY bank.payment_disputes
    ADD CONSTRAINT payment_disputes_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES bank.personal_transfers(transfer_id);

ALTER TABLE ONLY bank.personal_request_blocks
    ADD CONSTRAINT personal_request_blocks_report_id_fkey FOREIGN KEY (report_id) REFERENCES bank.personal_request_reports(id);

ALTER TABLE ONLY bank.personal_request_reminds
    ADD CONSTRAINT personal_request_reminds_request_id_fkey FOREIGN KEY (request_id) REFERENCES bank.personal_requests(id);

ALTER TABLE ONLY bank.personal_request_reports
    ADD CONSTRAINT personal_request_reports_request_id_fkey FOREIGN KEY (request_id) REFERENCES bank.personal_requests(id);

ALTER TABLE ONLY bank.personal_transfers
    ADD CONSTRAINT personal_transfers_request_id_fkey FOREIGN KEY (request_id) REFERENCES bank.personal_requests(id);

ALTER TABLE ONLY bank.received_holds
    ADD CONSTRAINT received_holds_transfer_id_fkey FOREIGN KEY (transfer_id) REFERENCES bank.personal_transfers(transfer_id) ON DELETE CASCADE;

ALTER TABLE ONLY bank.recovery_sweeps
    ADD CONSTRAINT recovery_sweeps_claim_id_fkey FOREIGN KEY (claim_id) REFERENCES bank.recovery_claims(id);

ALTER TABLE ONLY bank.salary_split_legs
    ADD CONSTRAINT salary_split_legs_network_id_fkey FOREIGN KEY (network_id) REFERENCES bank.salary_credits(network_id);

ALTER TABLE ONLY bank.salary_split_legs
    ADD CONSTRAINT salary_split_legs_space_id_fkey FOREIGN KEY (space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.schedule_revisions
    ADD CONSTRAINT schedule_revisions_schedule_id_fkey FOREIGN KEY (schedule_id) REFERENCES bank.scheduled_transfers(id);

ALTER TABLE ONLY bank.scheduled_notices
    ADD CONSTRAINT scheduled_notices_schedule_id_fkey FOREIGN KEY (schedule_id) REFERENCES bank.scheduled_transfers(id);

ALTER TABLE ONLY bank.scheduled_transfers
    ADD CONSTRAINT scheduled_transfers_from_space_id_fkey FOREIGN KEY (from_space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.scheduled_transfers
    ADD CONSTRAINT scheduled_transfers_to_space_id_fkey FOREIGN KEY (to_space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.shared_pot_activity
    ADD CONSTRAINT shared_pot_activity_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.shared_pot_activity
    ADD CONSTRAINT shared_pot_activity_space_id_fkey FOREIGN KEY (space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.shared_pot_cards
    ADD CONSTRAINT shared_pot_cards_card_id_fkey FOREIGN KEY (card_id) REFERENCES bank.cards(id);

ALTER TABLE ONLY bank.shared_pot_cards
    ADD CONSTRAINT shared_pot_cards_space_id_fkey FOREIGN KEY (space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.shared_pot_invites
    ADD CONSTRAINT shared_pot_invites_space_id_fkey FOREIGN KEY (space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.shared_pot_members
    ADD CONSTRAINT shared_pot_members_invite_id_fkey FOREIGN KEY (invite_id) REFERENCES bank.shared_pot_invites(id);

ALTER TABLE ONLY bank.shared_pot_members
    ADD CONSTRAINT shared_pot_members_space_id_fkey FOREIGN KEY (space_id) REFERENCES bank.spaces(id);

ALTER TABLE ONLY bank.transfer_executions
    ADD CONSTRAINT transfer_executions_schedule_id_fkey FOREIGN KEY (schedule_id) REFERENCES bank.scheduled_transfers(id);
