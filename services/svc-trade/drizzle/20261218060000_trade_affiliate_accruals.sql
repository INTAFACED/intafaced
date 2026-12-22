-- svc-trade: the whole database as of 210 earlier steps. It keeps the name of the last of them, so a database that ran them all skips it.

CREATE TYPE trade.algo_kind AS ENUM (
    'twap',
    'vwap',
    'pov',
    'chase'
);

CREATE TYPE trade.algo_status AS ENUM (
    'active',
    'paused',
    'cancelled',
    'completed',
    'halted'
);

CREATE TYPE trade.asset_class AS ENUM (
    'crypto',
    'commodity',
    'forex'
);

CREATE TYPE trade.convert_quote_lifecycle AS ENUM (
    'open',
    'bound',
    'settled'
);

CREATE TYPE trade.futures_contract_style AS ENUM (
    'perpetual',
    'dated'
);

CREATE TYPE trade.futures_family AS ENUM (
    'linear',
    'inverse'
);

CREATE TYPE trade.instrument_unit AS ENUM (
    'unit',
    'troy_ounce',
    'barrel',
    'mmbtu'
);

CREATE TYPE trade.liquidity AS ENUM (
    'maker',
    'taker'
);

CREATE TYPE trade.margin_mode AS ENUM (
    'cross',
    'isolated'
);

CREATE TYPE trade.market_kind AS ENUM (
    'spot',
    'futures',
    'options'
);

CREATE TYPE trade.market_status AS ENUM (
    'pending',
    'active',
    'halted',
    'delisted'
);

CREATE TYPE trade.option_style AS ENUM (
    'european'
);

CREATE TYPE trade.option_type AS ENUM (
    'call',
    'put'
);

CREATE TYPE trade.order_side AS ENUM (
    'buy',
    'sell'
);

CREATE TYPE trade.order_status AS ENUM (
    'pending',
    'open',
    'filled',
    'cancelled',
    'rejected',
    'expired',
    'recovery_required',
    'hold_unknown'
);

CREATE TYPE trade.order_type AS ENUM (
    'market',
    'limit'
);

CREATE TYPE trade.otc_quote_lifecycle AS ENUM (
    'open',
    'bound',
    'settled',
    'expired'
);

CREATE TYPE trade.position_side AS ENUM (
    'long',
    'short'
);

CREATE TYPE trade.position_status AS ENUM (
    'open',
    'closed',
    'liquidated',
    'closing'
);

CREATE TYPE trade.time_in_force AS ENUM (
    'GTC',
    'IOC',
    'FOK',
    'PO',
    'GTD',
    'GTT'
);

CREATE TYPE trade.trading_schedule AS ENUM (
    'crypto-24x7',
    'fx-global',
    'cme-globex',
    'test-sunday-minute'
);

CREATE FUNCTION trade.account_control_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN RAISE EXCEPTION 'immutable account control evidence' USING ERRCODE = '23514'; END;
$$;

CREATE FUNCTION trade.copy_bots_pauses_close_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.copy_bots_pauses: a pause is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.resumed_at IS NOT NULL
     OR NEW.scope_kind IS DISTINCT FROM OLD.scope_kind OR NEW.scope_value IS DISTINCT FROM OLD.scope_value
     OR NEW.scope_ref IS DISTINCT FROM OLD.scope_ref OR NEW.pause_request_id IS DISTINCT FROM OLD.pause_request_id
     OR NEW.paused_by IS DISTINCT FROM OLD.paused_by OR NEW.pause_approver IS DISTINCT FROM OLD.pause_approver
     OR NEW.paused_at IS DISTINCT FROM OLD.paused_at THEN
    RAISE EXCEPTION 'trade.copy_bots_pauses: only resuming may change a pause, once.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.copy_disclosure_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'copy disclosure acceptance is append-only' USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION trade.copy_lead_applications_forward() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'pending' AND NEW.status IN ('awaiting_second', 'rejected'))
    OR (OLD.status = 'awaiting_second' AND NEW.status IN ('approved', 'rejected'))
  ) THEN
    RAISE EXCEPTION 'trade.copy_lead_applications: % cannot become %.', OLD.status, NEW.status USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD.status IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'trade.copy_lead_applications: a decided application is final.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.copy_leader_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'copy leader record is append-only' USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION trade.copy_mirror_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'copy_mirror_events is append-only: % refused', TG_OP
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION trade.copy_venue_follows_fixed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'trade.copy_venue_follows: a binding never changes and is never deleted.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION trade.funding_rate_period_closed() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.status = 'published' THEN
    RAISE EXCEPTION 'a funding rate period is closed once published' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.futures_cancel_protection_on_close() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  UPDATE "trade"."futures_conditional_orders"
  SET "status" = 'cancelled',
      "cancel_reason" = 'position_closed',
      "updated_at" = now()
  WHERE "position_id" = NEW."id"
    AND "user_id" = NEW."user_id"
    AND "attachment" IS NOT NULL
    AND "status" = 'armed';
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.operation_intent_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.user_id <> OLD.user_id OR NEW.business_id <> OLD.business_id
    OR NEW.intent IS DISTINCT FROM OLD.intent OR NEW.payload IS DISTINCT FROM OLD.payload
    OR NEW.identity_requested IS DISTINCT FROM OLD.identity_requested OR NEW.prepared_at <> OLD.prepared_at
    OR (OLD.decision IS NOT NULL AND NEW.decision IS DISTINCT FROM OLD.decision)
    OR (OLD.admission IS NOT NULL AND NEW.admission IS DISTINCT FROM OLD.admission) THEN
    RAISE EXCEPTION 'immutable operation intent' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.operator_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'operator record is append-only' USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION trade.order_events_immutable() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % refused (execution reports cannot be changed)',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION trade.order_events_no_truncate() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: TRUNCATE refused (execution reports cannot be changed)',
    TG_TABLE_NAME
    USING ERRCODE = '23514';
END;
$$;

CREATE FUNCTION trade.tier_passes_end_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.tier_passes: a pass is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF OLD."ended_at" IS NOT NULL
     OR (NEW."id", NEW."pass_key", NEW."user_id", NEW."campaign_id", NEW."tier_id", NEW."starts_at", NEW."ends_at",
         NEW."schedule_version", NEW."granted_by", NEW."created_at")
        IS DISTINCT FROM
        (OLD."id", OLD."pass_key", OLD."user_id", OLD."campaign_id", OLD."tier_id", OLD."starts_at", OLD."ends_at",
         OLD."schedule_version", OLD."granted_by", OLD."created_at") THEN
    RAISE EXCEPTION 'trade.tier_passes: only an open pass''s end is written, once.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_actions_write_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_actions: a prepared action is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.business_key IS DISTINCT FROM OLD.business_key
     OR NEW.venue_id IS DISTINCT FROM OLD.venue_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.prepared IS DISTINCT FROM OLD.prepared OR NEW.digest IS DISTINCT FROM OLD.digest
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.builder_fee_bases IS DISTINCT FROM OLD.builder_fee_bases
     OR (OLD.signature IS NOT NULL AND (NEW.signature IS DISTINCT FROM OLD.signature OR NEW.signed_at IS DISTINCT FROM OLD.signed_at)) THEN
    RAISE EXCEPTION 'trade.user_venue_actions: only the first signature and the latest answer may be written.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_agent_connections_end_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_agent_connections: a connection is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.key_id IS DISTINCT FROM OLD.key_id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.account_id IS DISTINCT FROM OLD.account_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.ended_at IS NOT NULL AND NEW.ended_at IS DISTINCT FROM OLD.ended_at) THEN
    RAISE EXCEPTION 'trade.user_venue_agent_connections: only an active connection may end, once.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_agent_desk_audit_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'trade.user_venue_agent_desk_audit: the audit log is append-only.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION trade.user_venue_agent_moves_settle_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_agent_moves: a move is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.account_id IS DISTINCT FROM OLD.account_id
     OR NEW.move_id IS DISTINCT FROM OLD.move_id OR NEW.direction IS DISTINCT FROM OLD.direction
     OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.state <> 'pending' AND NEW.state IS DISTINCT FROM OLD.state) THEN
    RAISE EXCEPTION 'trade.user_venue_agent_moves: only a pending move''s state may change, once.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_agent_order_calls_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'trade.user_venue_agent_order_calls: the log is append-only.' USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION trade.user_venue_algo_orders_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_algo_orders: an order is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.owner IS DISTINCT FROM OLD.owner
     OR NEW.venue_id IS DISTINCT FROM OLD.venue_id OR NEW.client_key IS DISTINCT FROM OLD.client_key
     OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.symbol IS DISTINCT FROM OLD.symbol OR NEW.side IS DISTINCT FROM OLD.side
     OR NEW.duration_ms IS DISTINCT FROM OLD.duration_ms OR NEW.slice_interval_ms IS DISTINCT FROM OLD.slice_interval_ms
     OR NEW.lot_size IS DISTINCT FROM OLD.lot_size OR NEW.limit_price IS DISTINCT FROM OLD.limit_price
     OR NEW.agent_address IS DISTINCT FROM OLD.agent_address OR NEW.region IS DISTINCT FROM OLD.region
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.total_qty > OLD.total_qty OR NEW.next_slice < OLD.next_slice
     OR ((NEW.trigger_price IS DISTINCT FROM OLD.trigger_price OR NEW.trigger_above IS DISTINCT FROM OLD.trigger_above)
         AND OLD.triggered_at IS NOT NULL)
     OR OLD.status IN ('cancelled', 'completed', 'failed') THEN
    RAISE EXCEPTION 'trade.user_venue_algo_orders: only a live order changes: its state, its quantity down, its trigger while it waits and its progress.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_auto_top_up_adds_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_auto_top_up_adds: a top-up is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.setting_id IS DISTINCT FROM OLD.setting_id OR NEW.sequence IS DISTINCT FROM OLD.sequence
     OR NEW.run IS DISTINCT FROM OLD.run OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.change_key IS DISTINCT FROM OLD.change_key
     OR NEW.agent_address IS DISTINCT FROM OLD.agent_address OR NEW.margin_at IS DISTINCT FROM OLD.margin_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR OLD.state <> 'sending' THEN
    RAISE EXCEPTION 'trade.user_venue_auto_top_up_adds: only a sending top-up changes, and only its state.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_engine_protections_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_engine_protections: a protection is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.owner IS DISTINCT FROM OLD.owner
     OR NEW.client_key IS DISTINCT FROM OLD.client_key OR NEW.symbol IS DISTINCT FROM OLD.symbol OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.side IS DISTINCT FROM OLD.side OR NEW.quantity IS DISTINCT FROM OLD.quantity
     OR NEW.trigger_source IS DISTINCT FROM OLD.trigger_source OR NEW.trigger_price IS DISTINCT FROM OLD.trigger_price
     OR NEW.trailing_distance IS DISTINCT FROM OLD.trailing_distance OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.region IS DISTINCT FROM OLD.region
     OR OLD.status IN ('fired', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'trade.user_venue_engine_protections: only a live protection changes, and only its state.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_own_agent_draws_settle_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_own_agent_draws: a draw is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.allowance_id IS DISTINCT FROM OLD.allowance_id
     OR NEW.order_id IS DISTINCT FROM OLD.order_id OR NEW.symbol IS DISTINCT FROM OLD.symbol OR NEW.side IS DISTINCT FROM OLD.side
     OR NEW.order_type IS DISTINCT FROM OLD.order_type OR NEW.size IS DISTINCT FROM OLD.size OR NEW.price IS DISTINCT FROM OLD.price
     OR NEW.amount IS DISTINCT FROM OLD.amount OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR (OLD.state = 'refused' AND NEW.state IS DISTINCT FROM OLD.state) THEN
    RAISE EXCEPTION 'trade.user_venue_own_agent_draws: only an admitted draw may be refused, once.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_own_agent_rebalances_decide_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_own_agent_rebalances: a proposal is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.proposal_id IS DISTINCT FROM OLD.proposal_id
     OR NEW.agent_id IS DISTINCT FROM OLD.agent_id OR NEW.allowance_id IS DISTINCT FROM OLD.allowance_id
     OR NEW.sub_account IS DISTINCT FROM OLD.sub_account OR NEW.asset IS DISTINCT FROM OLD.asset
     OR NEW.targets IS DISTINCT FROM OLD.targets OR NEW.holdings IS DISTINCT FROM OLD.holdings
     OR NEW.total_value IS DISTINCT FROM OLD.total_value OR NEW.orders IS DISTINCT FROM OLD.orders
     OR NEW.created_at IS DISTINCT FROM OLD.created_at OR OLD.status <> 'proposed' THEN
    RAISE EXCEPTION 'trade.user_venue_own_agent_rebalances: only a proposed one may be decided, once.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_risk_alerts_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_risk_alerts: an alert is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (to_jsonb(NEW) - 'published_at') IS DISTINCT FROM (to_jsonb(OLD) - 'published_at') OR OLD.published_at IS NOT NULL THEN
    RAISE EXCEPTION 'trade.user_venue_risk_alerts: only an unpublished alert changes, and only to record its publication.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.user_venue_spot_conditionals_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_spot_conditionals: an order is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.owner IS DISTINCT FROM OLD.owner
     OR NEW.venue_id IS DISTINCT FROM OLD.venue_id OR NEW.client_key IS DISTINCT FROM OLD.client_key
     OR NEW.kind IS DISTINCT FROM OLD.kind OR NEW.symbol IS DISTINCT FROM OLD.symbol OR NEW.side IS DISTINCT FROM OLD.side
     OR NEW.quantity IS DISTINCT FROM OLD.quantity OR NEW.take_profit_price IS DISTINCT FROM OLD.take_profit_price
     OR NEW.entry_price IS DISTINCT FROM OLD.entry_price OR NEW.entry_tif IS DISTINCT FROM OLD.entry_tif
     OR NEW.close_price IS DISTINCT FROM OLD.close_price OR NEW.agent_address IS DISTINCT FROM OLD.agent_address
     OR NEW.region IS DISTINCT FROM OLD.region OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.expire_at IS DISTINCT FROM OLD.expire_at
     OR (OLD.exit_quantity IS NOT NULL AND NEW.exit_quantity IS DISTINCT FROM OLD.exit_quantity)
     OR ((NEW.trigger_price IS DISTINCT FROM OLD.trigger_price OR NEW.limit_price IS DISTINCT FROM OLD.limit_price)
         AND OLD.status NOT IN ('armed', 'open', 'entry'))
     OR OLD.status IN ('fired', 'filled', 'failed', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'trade.user_venue_spot_conditionals: only a live order changes, and only its state, a live stop''s prices or its exit size once.'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.venue_delisting_notices_publish_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.venue_delisting_notices: a notice row is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.notice_key IS DISTINCT FROM OLD.notice_key OR NEW.approval_id IS DISTINCT FROM OLD.approval_id
     OR NEW.venue_id IS DISTINCT FROM OLD.venue_id OR NEW.symbol IS DISTINCT FROM OLD.symbol
     OR NEW.delists_at IS DISTINCT FROM OLD.delists_at OR NEW.scheduled_at IS DISTINCT FROM OLD.scheduled_at
     OR (OLD.published_at IS NOT NULL AND NEW.published_at IS DISTINCT FROM OLD.published_at) THEN
    RAISE EXCEPTION 'trade.venue_delisting_notices: only the first published time may be written.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.venue_listing_versions_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION '%: a version is never changed or deleted; write a new one.', TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION trade.vip_application_events_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'trade.vip_application_events is append-only: % is not permitted.', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE FUNCTION trade.vip_applications_status_forward() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."status" IS DISTINCT FROM OLD."status" AND NOT (
       (OLD."status" = 'pending' AND NEW."status" IN ('approved', 'approved_no_trial', 'rejected'))
    OR (OLD."status" = 'approved_no_trial' AND NEW."status" = 'approved')
  ) THEN
    RAISE EXCEPTION 'trade.vip_applications: % cannot become %.', OLD."status", NEW."status" USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.vip_applications_status_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.vip_applications rows are kept: DELETE is not permitted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF (NEW."id", NEW."user_id", NEW."request_id", NEW."request_key", NEW."proof_file_name", NEW."proof_content_type",
      NEW."proof_byte_length", NEW."proof_sha256", NEW."proof_ciphertext", NEW."proof_nonce", NEW."note",
      NEW."schedule_version", NEW."created_at")
     IS DISTINCT FROM
     (OLD."id", OLD."user_id", OLD."request_id", OLD."request_key", OLD."proof_file_name", OLD."proof_content_type",
      OLD."proof_byte_length", OLD."proof_sha256", OLD."proof_ciphertext", OLD."proof_nonce", OLD."note",
      OLD."schedule_version", OLD."created_at") THEN
    RAISE EXCEPTION 'trade.vip_applications: only the status changes.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION trade.vip_trials_append_only() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'trade.vip_trials is append-only: % is not permitted.', TG_OP USING ERRCODE = 'restrict_violation';
END;
$$;

CREATE TABLE trade.account_control_history (
    audit_id uuid NOT NULL,
    request_id uuid NOT NULL,
    target_user_id uuid NOT NULL,
    result jsonb NOT NULL,
    occurred_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.account_control_requests (
    request_id uuid NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL
);

CREATE TABLE trade.account_position_modes (
    user_id text NOT NULL,
    mode text NOT NULL,
    source text NOT NULL,
    client_mode_id text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT account_position_modes_mode_check CHECK ((mode = ANY (ARRAY['one_way'::text, 'hedge'::text])))
);

CREATE TABLE trade.account_restrictions (
    user_id uuid NOT NULL,
    restricted boolean DEFAULT false NOT NULL,
    version bigint DEFAULT 0 NOT NULL,
    CONSTRAINT account_restrictions_version_check CHECK ((version >= 0))
);

CREATE TABLE trade.adl_action_disclosures (
    event_id uuid NOT NULL,
    at timestamp with time zone NOT NULL,
    version text NOT NULL,
    bankrupt_position_id uuid NOT NULL,
    candidate_position_id uuid NOT NULL,
    candidate_user_id uuid NOT NULL,
    size_to_reduce numeric(38,18) NOT NULL,
    before_action boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT adl_action_disclosures_before_ck CHECK ((before_action = true)),
    CONSTRAINT adl_action_disclosures_size_ck CHECK ((size_to_reduce > (0)::numeric))
);

CREATE TABLE trade.adl_disclosure_acks (
    user_id uuid NOT NULL,
    version text NOT NULL,
    acknowledged_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.affiliate_accruals (
    fee_event_id text NOT NULL,
    fill_id uuid NOT NULL,
    user_id uuid NOT NULL,
    fee_amount numeric(38,18) NOT NULL,
    fee_asset text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    accrued_at timestamp with time zone,
    attempts integer DEFAULT 0 NOT NULL,
    last_attempt_at timestamp with time zone,
    last_error text,
    CONSTRAINT trade_affiliate_accruals_attempts_nonneg_ck CHECK ((attempts >= 0)),
    CONSTRAINT trade_affiliate_accruals_fee_positive_ck CHECK ((fee_amount > (0)::numeric)),
    CONSTRAINT trade_affiliate_accruals_order_ck CHECK (((accrued_at IS NULL) OR (accrued_at >= created_at)))
);

CREATE TABLE trade.algo_parents (
    id text NOT NULL,
    user_id text NOT NULL,
    sub_account_id text,
    market_id uuid NOT NULL,
    symbol text NOT NULL,
    side trade.order_side NOT NULL,
    kind trade.algo_kind DEFAULT 'twap'::trade.algo_kind NOT NULL,
    total_qty numeric(38,18) NOT NULL,
    duration_ms integer NOT NULL,
    slice_interval_ms integer NOT NULL,
    limit_price numeric(38,18),
    status trade.algo_status DEFAULT 'active'::trade.algo_status NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    started_at timestamp with time zone NOT NULL,
    paused_at timestamp with time zone,
    halt_reason text,
    slices_planned integer NOT NULL,
    next_slice_index integer DEFAULT 0 NOT NULL,
    plan_slices jsonb NOT NULL,
    children jsonb DEFAULT '[]'::jsonb NOT NULL,
    misses jsonb DEFAULT '[]'::jsonb NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    next_due_at timestamp with time zone NOT NULL,
    projected_ends_at timestamp with time zone NOT NULL,
    schedule_stretch_reason text,
    grant_claims jsonb,
    participation_bps integer,
    lot_size numeric,
    arrival_mark numeric(38,18),
    arrival_mark_at timestamp with time zone,
    random_seed bigint,
    trigger_price numeric(38,18),
    trigger_above boolean,
    triggered_at timestamp with time zone,
    pov_basis text,
    chase_max_distance_bps integer,
    chase_start_price numeric(38,18),
    CONSTRAINT algo_parents_chase_ck CHECK ((((kind = 'chase'::trade.algo_kind) AND (chase_max_distance_bps IS NOT NULL) AND ((chase_max_distance_bps >= 1) AND (chase_max_distance_bps <= 10000)) AND (chase_start_price IS NOT NULL) AND (chase_start_price > (0)::numeric) AND (limit_price IS NULL)) OR ((kind <> 'chase'::trade.algo_kind) AND (chase_max_distance_bps IS NULL) AND (chase_start_price IS NULL)))),
    CONSTRAINT algo_parents_duration_positive_ck CHECK (((duration_ms > 0) AND (slice_interval_ms > 0))),
    CONSTRAINT algo_parents_participation_bps_ck CHECK ((((kind = 'pov'::trade.algo_kind) AND (participation_bps IS NOT NULL) AND (participation_bps >= 1) AND (participation_bps <= 10000) AND (lot_size IS NOT NULL) AND (lot_size > (0)::numeric)) OR ((kind <> 'pov'::trade.algo_kind) AND (participation_bps IS NULL)))),
    CONSTRAINT algo_parents_pov_basis_ck CHECK (((pov_basis IS NULL) OR ((kind = 'pov'::trade.algo_kind) AND (pov_basis = ANY (ARRAY['traded_volume'::text, 'opposite_liquidity'::text]))))),
    CONSTRAINT algo_parents_qty_positive_ck CHECK ((total_qty > (0)::numeric)),
    CONSTRAINT algo_parents_random_trigger_ck CHECK ((((random_seed IS NULL) OR ((kind = 'twap'::trade.algo_kind) AND (random_seed >= 0) AND (random_seed <= '4294967295'::bigint))) AND ((trigger_price IS NULL) OR ((kind = 'twap'::trade.algo_kind) AND (trigger_price > (0)::numeric) AND (trigger_above IS NOT NULL))) AND ((triggered_at IS NULL) OR (trigger_price IS NOT NULL)))),
    CONSTRAINT algo_parents_slices_ck CHECK (((slices_planned > 0) AND (next_slice_index >= 0))),
    CONSTRAINT algo_parents_stretch_reason_ck CHECK (((schedule_stretch_reason IS NULL) OR (schedule_stretch_reason = ANY (ARRAY['user_pause'::text, 'tick_outage'::text]))))
);

CREATE TABLE trade.algo_scheduler_heartbeat (
    instance_id text NOT NULL,
    last_tick_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.builder_mode_alerts (
    id bigint NOT NULL,
    venue_id text NOT NULL,
    builder text NOT NULL,
    mode_seen text NOT NULL,
    required_mode text NOT NULL,
    contact text NOT NULL,
    opened_at timestamp with time zone NOT NULL,
    cleared_at timestamp with time zone,
    cleared_mode text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT builder_mode_alerts_cleared_ck CHECK (((cleared_at IS NULL) = (cleared_mode IS NULL)))
);

CREATE SEQUENCE trade.builder_mode_alerts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.builder_mode_alerts_id_seq OWNED BY trade.builder_mode_alerts.id;

CREATE TABLE trade.builder_recovery_records (
    id bigint NOT NULL,
    builder text NOT NULL,
    kind text NOT NULL,
    method text,
    last_tested_at timestamp with time zone,
    recorded_by text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    request_key text NOT NULL,
    CONSTRAINT builder_recovery_records_fields_ck CHECK ((((kind = 'recorded'::text) AND (method IS NOT NULL) AND (last_tested_at IS NOT NULL)) OR ((kind = 'withdrawn'::text) AND (method IS NULL) AND (last_tested_at IS NULL)))),
    CONSTRAINT builder_recovery_records_kind_ck CHECK ((kind = ANY (ARRAY['recorded'::text, 'withdrawn'::text])))
);

CREATE SEQUENCE trade.builder_recovery_records_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.builder_recovery_records_id_seq OWNED BY trade.builder_recovery_records.id;

CREATE TABLE trade.cancel_all_after (
    user_id uuid NOT NULL,
    timeout_sec integer NOT NULL,
    deadline_at timestamp with time zone NOT NULL,
    grant_claims jsonb NOT NULL,
    grant_expires_at timestamp with time zone NOT NULL,
    armed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT cancel_all_after_grant_ck CHECK ((grant_expires_at >= deadline_at)),
    CONSTRAINT cancel_all_after_timeout_ck CHECK ((timeout_sec > 0))
);

CREATE TABLE trade.chart_data_class (
    symbol text NOT NULL,
    version bigint NOT NULL,
    data_class text,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT chart_data_class_data_class_check CHECK (((data_class IS NULL) OR (data_class = ANY (ARRAY['real_time'::text, 'delayed'::text, 'end_of_day'::text])))),
    CONSTRAINT chart_data_class_symbol_check CHECK (((char_length(symbol) >= 1) AND (char_length(symbol) <= 64))),
    CONSTRAINT chart_data_class_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.chart_feed_controls (
    id bigint NOT NULL,
    symbol text NOT NULL,
    action text NOT NULL,
    from_source text NOT NULL,
    to_source text NOT NULL,
    from_state text NOT NULL,
    to_state text NOT NULL,
    version bigint NOT NULL,
    reason text NOT NULL,
    proposer_id text NOT NULL,
    approver_id text NOT NULL,
    executor_id text NOT NULL,
    approval_id text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT chart_feed_controls_action_check CHECK ((action = ANY (ARRAY['switch_source'::text, 'disable'::text, 'enable'::text, 'delist_with_history'::text]))),
    CONSTRAINT chart_feed_controls_from_state_check CHECK ((from_state = ANY (ARRAY['on'::text, 'disabled'::text, 'delisted_with_history'::text]))),
    CONSTRAINT chart_feed_controls_reason_check CHECK (((char_length(btrim(reason)) >= 3) AND (char_length(btrim(reason)) <= 500))),
    CONSTRAINT chart_feed_controls_symbol_check CHECK (((char_length(symbol) >= 1) AND (char_length(symbol) <= 64))),
    CONSTRAINT chart_feed_controls_to_state_check CHECK ((to_state = ANY (ARRAY['on'::text, 'disabled'::text, 'delisted_with_history'::text]))),
    CONSTRAINT chart_feed_controls_two_people_ck CHECK ((lower(btrim(proposer_id)) <> lower(btrim(approver_id)))),
    CONSTRAINT chart_feed_controls_version_check CHECK ((version >= 1))
);

CREATE SEQUENCE trade.chart_feed_controls_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.chart_feed_controls_id_seq OWNED BY trade.chart_feed_controls.id;

CREATE TABLE trade.chart_feed_state (
    symbol text NOT NULL,
    source text NOT NULL,
    state text NOT NULL,
    version bigint NOT NULL,
    delisted_at timestamp with time zone,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT chart_feed_state_delisted_ck CHECK (((state = 'delisted_with_history'::text) = (delisted_at IS NOT NULL))),
    CONSTRAINT chart_feed_state_source_check CHECK ((source ~ '^[a-z][a-z0-9_-]{0,31}$'::text)),
    CONSTRAINT chart_feed_state_state_check CHECK ((state = ANY (ARRAY['on'::text, 'disabled'::text, 'delisted_with_history'::text]))),
    CONSTRAINT chart_feed_state_symbol_check CHECK (((char_length(symbol) >= 1) AND (char_length(symbol) <= 64))),
    CONSTRAINT chart_feed_state_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.chart_owner_values (
    version bigint NOT NULL,
    compare_cap integer,
    chart_count_limit integer,
    drawing_cap integer,
    brush_point_cap integer,
    delayed_boundary_seconds integer,
    operator_id text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    render_budget_ms integer,
    order_protection_bps integer,
    queue_fill_window_seconds integer,
    stale_age_seconds integer,
    CONSTRAINT chart_owner_values_brush_point_cap_check CHECK (((brush_point_cap IS NULL) OR ((brush_point_cap >= 1) AND (brush_point_cap <= 100000)))),
    CONSTRAINT chart_owner_values_chart_count_limit_check CHECK (((chart_count_limit IS NULL) OR ((chart_count_limit >= 1) AND (chart_count_limit <= 64)))),
    CONSTRAINT chart_owner_values_compare_cap_check CHECK (((compare_cap IS NULL) OR ((compare_cap >= 1) AND (compare_cap <= 50)))),
    CONSTRAINT chart_owner_values_delayed_boundary_seconds_check CHECK (((delayed_boundary_seconds IS NULL) OR ((delayed_boundary_seconds >= 1) AND (delayed_boundary_seconds <= 86400)))),
    CONSTRAINT chart_owner_values_drawing_cap_check CHECK (((drawing_cap IS NULL) OR ((drawing_cap >= 1) AND (drawing_cap <= 10000)))),
    CONSTRAINT chart_owner_values_order_protection_bps_check CHECK (((order_protection_bps IS NULL) OR ((order_protection_bps >= 1) AND (order_protection_bps <= 10000)))),
    CONSTRAINT chart_owner_values_queue_fill_window_seconds_check CHECK (((queue_fill_window_seconds IS NULL) OR ((queue_fill_window_seconds >= 1) AND (queue_fill_window_seconds <= 86400)))),
    CONSTRAINT chart_owner_values_render_budget_ms_check CHECK (((render_budget_ms IS NULL) OR ((render_budget_ms >= 1) AND (render_budget_ms <= 60000)))),
    CONSTRAINT chart_owner_values_stale_age_seconds_check CHECK (((stale_age_seconds IS NULL) OR ((stale_age_seconds >= 1) AND (stale_age_seconds <= 86400)))),
    CONSTRAINT chart_owner_values_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.convert_limits (
    id uuid NOT NULL,
    user_id text NOT NULL,
    client_limit_id text NOT NULL,
    symbol text NOT NULL,
    market_id text NOT NULL,
    side text NOT NULL,
    from_asset text NOT NULL,
    to_asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    target_rate numeric(38,18) NOT NULL,
    status text NOT NULL,
    quote_id text,
    fill_id text,
    paid numeric(38,18),
    received numeric(38,18),
    end_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT convert_limits_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT convert_limits_filled_ck CHECK (((status <> 'filled'::text) OR ((fill_id IS NOT NULL) AND (paid IS NOT NULL) AND (received IS NOT NULL)))),
    CONSTRAINT convert_limits_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT convert_limits_status_ck CHECK ((status = ANY (ARRAY['placing'::text, 'waiting'::text, 'triggered'::text, 'filled'::text, 'cancelling'::text, 'cancelled'::text, 'ended'::text]))),
    CONSTRAINT convert_limits_target_ck CHECK ((target_rate > (0)::numeric)),
    CONSTRAINT convert_limits_triggered_quote_ck CHECK (((status <> ALL (ARRAY['triggered'::text, 'filled'::text])) OR (quote_id IS NOT NULL)))
);

CREATE TABLE trade.convert_quotes (
    quote_id text NOT NULL,
    user_id text NOT NULL,
    lifecycle trade.convert_quote_lifecycle NOT NULL,
    symbol text NOT NULL,
    market_id text NOT NULL,
    side text NOT NULL,
    base_asset text NOT NULL,
    quote_asset text NOT NULL,
    in_asset text NOT NULL,
    out_asset text NOT NULL,
    in_amount numeric(38,18) NOT NULL,
    out_amount numeric(38,18) NOT NULL,
    requested_qty numeric(38,18) NOT NULL,
    filled_qty numeric(38,18) NOT NULL,
    book_notional numeric(38,18) NOT NULL,
    user_notional numeric(38,18) NOT NULL,
    avg_price numeric(38,18) NOT NULL,
    convert_spread_bps integer NOT NULL,
    fully_filled boolean NOT NULL,
    source_kind text NOT NULL,
    source_symbol text NOT NULL,
    source_as_of timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    fill_price numeric(38,18),
    fill_notional numeric(38,18),
    settled_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    client_convert_id text,
    refusal_code text,
    CONSTRAINT convert_quotes_amounts_positive_ck CHECK (((in_amount > (0)::numeric) AND (out_amount > (0)::numeric) AND (book_notional > (0)::numeric) AND (user_notional > (0)::numeric) AND (avg_price > (0)::numeric))),
    CONSTRAINT convert_quotes_bound_ck CHECK ((((lifecycle = 'open'::trade.convert_quote_lifecycle) AND (accepted_at IS NULL) AND (fill_price IS NULL) AND (fill_notional IS NULL) AND (settled_at IS NULL)) OR ((lifecycle = 'bound'::trade.convert_quote_lifecycle) AND (accepted_at IS NOT NULL) AND (fill_price IS NOT NULL) AND (fill_notional IS NOT NULL) AND (settled_at IS NULL)) OR ((lifecycle = 'settled'::trade.convert_quote_lifecycle) AND (accepted_at IS NOT NULL) AND (fill_price IS NOT NULL) AND (fill_notional IS NOT NULL) AND (settled_at IS NOT NULL)))),
    CONSTRAINT convert_quotes_qty_positive_ck CHECK (((requested_qty > (0)::numeric) AND (filled_qty > (0)::numeric))),
    CONSTRAINT convert_quotes_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT convert_quotes_source_ck CHECK (((source_kind = 'book'::text) AND (source_symbol <> ''::text))),
    CONSTRAINT convert_quotes_spread_bps_ck CHECK (((convert_spread_bps >= 0) AND (convert_spread_bps <= 5000)))
);

CREATE TABLE trade.copy_bots_pause_requests (
    id uuid NOT NULL,
    op text NOT NULL,
    scope_kind text NOT NULL,
    scope_value text NOT NULL,
    scope_ref text,
    status text DEFAULT 'awaiting_second'::text NOT NULL,
    approval_id text NOT NULL,
    proposed_by text NOT NULL,
    approver_id text,
    confirmed_by text,
    created_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT copy_bots_pause_requests_applied_ck CHECK (((status <> 'applied'::text) OR ((approver_id IS NOT NULL) AND (confirmed_by IS NOT NULL) AND (lower(btrim(approver_id)) <> lower(btrim(proposed_by))) AND (lower(btrim(confirmed_by)) <> lower(btrim(proposed_by)))))),
    CONSTRAINT copy_bots_pause_requests_kind_ck CHECK ((scope_kind = ANY (ARRAY['lead'::text, 'bot_type'::text, 'symbol'::text]))),
    CONSTRAINT copy_bots_pause_requests_op_ck CHECK ((op = ANY (ARRAY['pause'::text, 'resume'::text]))),
    CONSTRAINT copy_bots_pause_requests_proposer_ck CHECK ((length(btrim(proposed_by)) > 0)),
    CONSTRAINT copy_bots_pause_requests_status_ck CHECK ((status = ANY (ARRAY['awaiting_second'::text, 'applied'::text]))),
    CONSTRAINT copy_bots_pause_requests_value_ck CHECK (((length(btrim(scope_value)) >= 1) AND (length(btrim(scope_value)) <= 80)))
);

CREATE TABLE trade.copy_bots_pauses (
    id uuid NOT NULL,
    scope_kind text NOT NULL,
    scope_value text NOT NULL,
    scope_ref text,
    pause_request_id uuid NOT NULL,
    paused_by text NOT NULL,
    pause_approver text NOT NULL,
    paused_at timestamp with time zone NOT NULL,
    resume_request_id uuid,
    resumed_by text,
    resume_approver text,
    resumed_at timestamp with time zone,
    CONSTRAINT copy_bots_pauses_kind_ck CHECK ((scope_kind = ANY (ARRAY['lead'::text, 'bot_type'::text, 'symbol'::text]))),
    CONSTRAINT copy_bots_pauses_resumed_ck CHECK ((((resumed_at IS NULL) AND (resume_request_id IS NULL) AND (resumed_by IS NULL) AND (resume_approver IS NULL)) OR ((resumed_at IS NOT NULL) AND (resume_request_id IS NOT NULL) AND (resumed_by IS NOT NULL) AND (resume_approver IS NOT NULL)))),
    CONSTRAINT copy_bots_pauses_value_ck CHECK (((length(btrim(scope_value)) >= 1) AND (length(btrim(scope_value)) <= 80)))
);

CREATE TABLE trade.copy_close_orders (
    close_key text NOT NULL,
    follow_id text NOT NULL,
    leader_fill_id text NOT NULL,
    follower_order_id text NOT NULL,
    client_order_id text NOT NULL,
    qty numeric(38,18) NOT NULL,
    price numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT copy_close_orders_price_check CHECK ((price > (0)::numeric)),
    CONSTRAINT copy_close_orders_qty_check CHECK ((qty > (0)::numeric))
);

CREATE TABLE trade.copy_disclosure_acceptances (
    follower_id text NOT NULL,
    version text NOT NULL,
    accepted_at timestamp with time zone NOT NULL,
    client_accept_id text NOT NULL
);

CREATE TABLE trade.copy_fee_share_funds (
    venue_id text NOT NULL,
    claim_id text NOT NULL,
    asset_id text NOT NULL,
    claim_amount numeric(38,18) NOT NULL,
    amount numeric(38,18) NOT NULL,
    status text NOT NULL,
    ledger_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT copy_fee_share_funds_amount_ck CHECK (((amount > (0)::numeric) AND (amount <= claim_amount))),
    CONSTRAINT copy_fee_share_funds_claim_ck CHECK ((claim_amount > (0)::numeric)),
    CONSTRAINT copy_fee_share_funds_posted_ck CHECK (((status = 'posted'::text) = (ledger_tx_id IS NOT NULL))),
    CONSTRAINT copy_fee_share_funds_status_ck CHECK ((status = ANY (ARRAY['planned'::text, 'posted'::text])))
);

CREATE TABLE trade.copy_follow_reserves (
    reserve_key text NOT NULL,
    follow_id text NOT NULL,
    follower_id text NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    held_at timestamp with time zone NOT NULL,
    released_at timestamp with time zone,
    CONSTRAINT copy_follow_reserves_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT copy_follow_reserves_key_ck CHECK ((reserve_key = ('copy.reserve:'::text || follow_id))),
    CONSTRAINT copy_follow_reserves_release_ck CHECK (((released_at IS NULL) OR (released_at >= held_at)))
);

CREATE TABLE trade.copy_follows (
    follow_id text NOT NULL,
    follower_id text NOT NULL,
    leader_id text NOT NULL,
    region text NOT NULL,
    permitted_markets jsonb NOT NULL,
    max_notional_per_order numeric(38,18) NOT NULL,
    max_aggregate_exposure numeric(38,18) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    fee_share_killed boolean DEFAULT false NOT NULL,
    exposure numeric(38,18) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    max_loss numeric(38,18),
    relationship_state text DEFAULT 'ACTIVE'::text NOT NULL,
    max_slippage_bps integer,
    max_concurrent integer,
    max_drawdown numeric(38,18),
    peak_result numeric(38,18),
    fixed_order_size numeric(38,18),
    place_grant jsonb,
    session_key_hash text,
    session_key_prefix text,
    session_key_revoked boolean DEFAULT false NOT NULL,
    copy_cursor_at timestamp with time zone,
    copy_cursor_fill text,
    copy_rules jsonb DEFAULT '{}'::jsonb NOT NULL,
    CONSTRAINT copy_follows_caps_positive_ck CHECK (((max_notional_per_order > (0)::numeric) AND (max_aggregate_exposure > (0)::numeric))),
    CONSTRAINT copy_follows_exposure_nonneg_ck CHECK ((exposure >= (0)::numeric)),
    CONSTRAINT copy_follows_extra_limits_ck CHECK ((((max_slippage_bps IS NULL) OR ((max_slippage_bps >= 1) AND (max_slippage_bps <= 10000))) AND ((max_concurrent IS NULL) OR (max_concurrent >= 1)) AND ((max_drawdown IS NULL) OR (max_drawdown > (0)::numeric)))),
    CONSTRAINT copy_follows_fixed_order_size_ck CHECK (((fixed_order_size IS NULL) OR ((fixed_order_size > (0)::numeric) AND (fixed_order_size <= max_notional_per_order)))),
    CONSTRAINT copy_follows_max_loss_positive_ck CHECK (((max_loss IS NULL) OR (max_loss > (0)::numeric))),
    CONSTRAINT copy_follows_relationship_state_ck CHECK ((relationship_state = ANY (ARRAY['ACTIVE'::text, 'PAUSED'::text, 'STOPPING'::text, 'CLOSE_ONLY'::text, 'DETACHED'::text])))
);

CREATE TABLE trade.copy_lead_applications (
    id uuid NOT NULL,
    user_id text NOT NULL,
    display_name text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    approval_id text,
    proposed_by text,
    decided_by text,
    approver_id text,
    reason text,
    leader_ref text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT copy_lead_applications_approved_ck CHECK (((status <> 'approved'::text) OR ((approver_id IS NOT NULL) AND (leader_ref IS NOT NULL) AND (lower(btrim(approver_id)) <> lower(btrim(proposed_by)))))),
    CONSTRAINT copy_lead_applications_name_ck CHECK (((length(btrim(display_name)) >= 1) AND (length(btrim(display_name)) <= 80))),
    CONSTRAINT copy_lead_applications_rejected_ck CHECK (((status <> 'rejected'::text) OR ((reason IS NOT NULL) AND (length(btrim(reason)) >= 3)))),
    CONSTRAINT copy_lead_applications_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'awaiting_second'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT copy_lead_applications_user_ck CHECK ((length(btrim(user_id)) > 0)),
    CONSTRAINT copy_lead_applications_waiting_ck CHECK (((status <> 'awaiting_second'::text) OR ((approval_id IS NOT NULL) AND (proposed_by IS NOT NULL))))
);

CREATE TABLE trade.copy_lead_criteria (
    id uuid NOT NULL,
    min_track_record_days integer NOT NULL,
    set_by text NOT NULL,
    client_request_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT copy_lead_criteria_days_ck CHECK (((min_track_record_days >= 0) AND (min_track_record_days <= 3650))),
    CONSTRAINT copy_lead_criteria_set_by_ck CHECK ((length(btrim(set_by)) > 0))
);

CREATE TABLE trade.copy_lead_orders (
    order_id uuid NOT NULL,
    leader_user_id text NOT NULL,
    symbol text NOT NULL,
    side text NOT NULL,
    notional numeric(38,18) NOT NULL,
    lead boolean NOT NULL,
    not_lead_reason text,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT copy_lead_orders_notional_ck CHECK ((notional > (0)::numeric)),
    CONSTRAINT copy_lead_orders_reason_ck CHECK ((lead OR (not_lead_reason IS NOT NULL))),
    CONSTRAINT copy_lead_orders_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT copy_lead_orders_user_ck CHECK ((length(btrim(leader_user_id)) > 0))
);

CREATE TABLE trade.copy_leader_events (
    event_id uuid NOT NULL,
    leader_ref text NOT NULL,
    kind text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    published_detail jsonb NOT NULL,
    CONSTRAINT copy_leader_events_kind_ck CHECK ((kind = ANY (ARRAY['listing_edited'::text, 'strategy_version_changed'::text, 'suspended'::text, 'resumed'::text, 'delisted'::text, 'capacity_full'::text])))
);

CREATE TABLE trade.copy_leader_fixtures (
    leader_id text NOT NULL,
    realised_pnl text,
    closed_trades integer,
    winning_trades integer,
    window_start timestamp with time zone NOT NULL,
    window_end timestamp with time zone NOT NULL,
    source text NOT NULL,
    published_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.copy_leader_listing_audit (
    audit_id uuid NOT NULL,
    operator_id text NOT NULL,
    leader_ref text NOT NULL,
    leader_user_id text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    action text NOT NULL,
    client_request_id text NOT NULL,
    reason text,
    detail jsonb NOT NULL
);

CREATE TABLE trade.copy_leader_listings (
    leader_ref text NOT NULL,
    leader_user_id text NOT NULL,
    state text DEFAULT 'unlisted'::text NOT NULL,
    display_name text NOT NULL,
    record_kind text NOT NULL,
    tenure_start timestamp with time zone,
    assets jsonb NOT NULL,
    capacity integer,
    strategy_version text,
    published_return text,
    maximum_drawdown text,
    window_start timestamp with time zone,
    window_end timestamp with time zone,
    net_of_costs boolean,
    evidence_ref text,
    listed_at timestamp with time zone,
    state_changed_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    market_mode text DEFAULT 'spot'::text NOT NULL,
    CONSTRAINT copy_leader_listings_capacity_ck CHECK (((capacity IS NULL) OR (capacity >= 0))),
    CONSTRAINT copy_leader_listings_kind_ck CHECK ((record_kind = ANY (ARRAY['verified_live'::text, 'paper'::text, 'backtest'::text, 'imported'::text, 'self_reported'::text]))),
    CONSTRAINT copy_leader_listings_mode_ck CHECK ((market_mode = ANY (ARRAY['spot'::text, 'futures'::text, 'bot'::text, 'signal'::text]))),
    CONSTRAINT copy_leader_listings_state_ck CHECK ((state = ANY (ARRAY['unlisted'::text, 'listed'::text, 'suspended'::text, 'delisted'::text]))),
    CONSTRAINT copy_leader_listings_verified_evidence_ck CHECK (((record_kind <> 'verified_live'::text) OR ((evidence_ref IS NOT NULL) AND (length(btrim(evidence_ref)) > 0))))
);

CREATE TABLE trade.copy_leader_ops_requests (
    client_request_id text NOT NULL,
    kind text NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.copy_mirror_events (
    event_id uuid NOT NULL,
    follow_id text NOT NULL,
    leader_fill_id text NOT NULL,
    kind text NOT NULL,
    follower_order_id text,
    follower_fill_id text,
    quantity numeric(38,18),
    price numeric(38,18),
    basis_points bigint,
    code text,
    occurred_at timestamp with time zone NOT NULL,
    seq bigint NOT NULL,
    CONSTRAINT copy_mirror_events_kind_ck CHECK ((kind = ANY (ARRAY['intent'::text, 'planned'::text, 'placed'::text, 'partial'::text, 'filled'::text, 'rejected'::text, 'skipped'::text, 'divergence'::text])))
);

ALTER TABLE trade.copy_mirror_events ALTER COLUMN seq ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME trade.copy_mirror_events_seq_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE trade.copy_mirrored_fills (
    follow_id text NOT NULL,
    fill_id text NOT NULL,
    follower_id text NOT NULL,
    leader_id text NOT NULL,
    market_id text NOT NULL,
    side text NOT NULL,
    qty numeric(38,18) NOT NULL,
    notional numeric(38,18) NOT NULL,
    next_exposure numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT copy_mirrored_fills_amounts_ck CHECK (((qty > (0)::numeric) AND (notional > (0)::numeric) AND (next_exposure >= (0)::numeric))),
    CONSTRAINT copy_mirrored_fills_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text])))
);

CREATE TABLE trade.copy_period_stats (
    pair_key text NOT NULL,
    earnings_paid numeric(38,18) DEFAULT 0 NOT NULL,
    round_trips integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT copy_period_stats_nonneg_ck CHECK (((earnings_paid >= (0)::numeric) AND (round_trips >= 0)))
);

CREATE TABLE trade.copy_placed_mirrors (
    follow_id text NOT NULL,
    fill_id text NOT NULL,
    order_id text NOT NULL,
    client_order_id text NOT NULL,
    price numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT copy_placed_mirrors_price_ck CHECK ((price > (0)::numeric))
);

CREATE TABLE trade.copy_settled_fee_shares (
    follow_id text NOT NULL,
    fill_id text NOT NULL,
    leader_id text NOT NULL,
    follower_id text NOT NULL,
    asset_id text NOT NULL,
    protocol_fee numeric(38,18) NOT NULL,
    applied_share_bps integer NOT NULL,
    gross_leader_share numeric(38,18) NOT NULL,
    capped_leader_share numeric(38,18) NOT NULL,
    skipped_reason text,
    settled boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    venue_id text,
    venue_account text,
    venue_fill_id text,
    leader_fill_id text,
    filled_at timestamp with time zone,
    claim_id text,
    owe_tx_id text,
    CONSTRAINT copy_settled_fee_shares_amounts_ck CHECK (((protocol_fee >= (0)::numeric) AND (gross_leader_share >= (0)::numeric) AND (capped_leader_share >= (0)::numeric) AND (applied_share_bps >= 0) AND (applied_share_bps <= 10000))),
    CONSTRAINT copy_settled_fee_shares_skip_ck CHECK (((skipped_reason IS NULL) OR (skipped_reason = ANY (ARRAY['cap_reached'::text, 'zero_share'::text])))),
    CONSTRAINT copy_settled_fee_shares_venue_ck CHECK ((((venue_id IS NULL) AND (venue_account IS NULL) AND (venue_fill_id IS NULL) AND (leader_fill_id IS NULL) AND (filled_at IS NULL) AND (claim_id IS NULL) AND (owe_tx_id IS NULL)) OR ((venue_id IS NOT NULL) AND (venue_account IS NOT NULL) AND (venue_fill_id IS NOT NULL) AND (leader_fill_id IS NOT NULL) AND (filled_at IS NOT NULL) AND ((settled = false) OR ((claim_id IS NOT NULL) AND (owe_tx_id IS NOT NULL))))))
);

CREATE TABLE trade.copy_venue_follows (
    follow_id text NOT NULL,
    follower_id text NOT NULL,
    account_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT copy_venue_follows_follow_ck CHECK ((length(btrim(follow_id)) > 0))
);

CREATE TABLE trade.derivatives_eligibility_assessments (
    user_id uuid NOT NULL,
    submission_id text NOT NULL,
    rule_version bigint NOT NULL,
    answers jsonb NOT NULL,
    answers_fingerprint text NOT NULL,
    score integer NOT NULL,
    pass_mark integer NOT NULL,
    passed boolean NOT NULL,
    assessed_at timestamp with time zone NOT NULL,
    CONSTRAINT derivatives_eligibility_assessments_answers_check CHECK ((jsonb_typeof(answers) = 'object'::text)),
    CONSTRAINT derivatives_eligibility_assessments_pass_mark_check CHECK ((pass_mark >= 1)),
    CONSTRAINT derivatives_eligibility_assessments_score_check CHECK ((score >= 0)),
    CONSTRAINT derivatives_eligibility_assessments_submission_id_check CHECK (((length(submission_id) >= 1) AND (length(submission_id) <= 64)))
);

CREATE TABLE trade.derivatives_eligibility_rules (
    version bigint NOT NULL,
    questions jsonb NOT NULL,
    pass_mark integer NOT NULL,
    min_kyc_tier text NOT NULL,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT derivatives_eligibility_rules_min_kyc_tier_check CHECK ((min_kyc_tier = ANY (ARRAY['none'::text, 'basic'::text, 'full'::text, 'institutional'::text]))),
    CONSTRAINT derivatives_eligibility_rules_pass_mark_check CHECK ((pass_mark >= 1)),
    CONSTRAINT derivatives_eligibility_rules_questions_check CHECK (((jsonb_typeof(questions) = 'array'::text) AND (jsonb_array_length(questions) >= 1))),
    CONSTRAINT derivatives_eligibility_rules_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.fee_schedule_versions (
    id uuid NOT NULL,
    version bigint NOT NULL,
    schedule jsonb NOT NULL,
    effective_at timestamp with time zone NOT NULL,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    reason text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT fee_schedule_versions_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.fee_tier_snapshot_runs (
    instant timestamp with time zone NOT NULL,
    schedule_version text NOT NULL,
    accounts integer NOT NULL,
    completed_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fee_tier_snapshot_runs_accounts_check CHECK ((accounts >= 0))
);

CREATE TABLE trade.fee_tier_snapshots (
    key text NOT NULL,
    instant timestamp with time zone NOT NULL,
    user_id uuid NOT NULL,
    tier_id text NOT NULL,
    volume_30d numeric(38,18) NOT NULL,
    counted_fills integer NOT NULL,
    schedule_version text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fee_tier_snapshots_figures_ck CHECK (((volume_30d >= (0)::numeric) AND (counted_fills >= 0))),
    CONSTRAINT fee_tier_snapshots_key_ck CHECK ((key = ((('tier-snapshot:'::text || to_char((instant AT TIME ZONE 'UTC'::text), 'YYYY-MM-DD"T"HH24:MI"Z"'::text)) || ':'::text) || (user_id)::text)))
);

CREATE TABLE trade.feed_events (
    id bigint NOT NULL,
    symbol text NOT NULL,
    kind text NOT NULL,
    at timestamp with time zone NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    reason text NOT NULL,
    actor text NOT NULL,
    age_seconds integer NOT NULL,
    boundary_seconds integer NOT NULL,
    CONSTRAINT feed_events_actor_check CHECK ((actor = 'system'::text)),
    CONSTRAINT feed_events_age_seconds_check CHECK ((age_seconds >= 0)),
    CONSTRAINT feed_events_boundary_seconds_check CHECK ((boundary_seconds > 0)),
    CONSTRAINT feed_events_kind_check CHECK ((kind = ANY (ARRAY['drop'::text, 'reconnect'::text]))),
    CONSTRAINT feed_events_reason_check CHECK ((length(btrim(reason)) > 0)),
    CONSTRAINT feed_events_symbol_check CHECK (((length(symbol) >= 1) AND (length(symbol) <= 64)))
);

CREATE SEQUENCE trade.feed_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.feed_events_id_seq OWNED BY trade.feed_events.id;

CREATE TABLE trade.fills (
    id uuid NOT NULL,
    order_id uuid NOT NULL,
    counter_order_id uuid NOT NULL,
    market_id uuid NOT NULL,
    user_id uuid NOT NULL,
    side trade.order_side NOT NULL,
    liquidity trade.liquidity NOT NULL,
    price numeric(38,18) NOT NULL,
    qty numeric(38,18) NOT NULL,
    quote_amount numeric(38,18) NOT NULL,
    fee_asset text NOT NULL,
    fee_amount numeric(38,18) NOT NULL,
    fee_bps numeric(8,0) NOT NULL,
    sequence integer NOT NULL,
    ts timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    session_id text,
    api_key_id text,
    rebate_bps integer,
    rebate_amount numeric(38,18),
    rebate_asset text,
    fee_fallback text,
    booked_at timestamp with time zone,
    pay_tried_at timestamp with time zone,
    CONSTRAINT fills_fee_bounded_ck CHECK (((fee_bps >= (0)::numeric) AND (fee_bps < (10000)::numeric))),
    CONSTRAINT fills_positive_ck CHECK (((price > (0)::numeric) AND (qty > (0)::numeric) AND (quote_amount > (0)::numeric) AND (fee_amount >= (0)::numeric)))
);

COMMENT ON COLUMN trade.fills.session_id IS 'Copied from the order at settle. Fill without session or API-key id refuses.';

COMMENT ON COLUMN trade.fills.api_key_id IS 'Copied from the order at settle (or house-mm for seed maker).';

CREATE TABLE trade.funding_index_sources (
    id uuid NOT NULL,
    market_id text NOT NULL,
    version bigint NOT NULL,
    sources jsonb DEFAULT '[]'::jsonb NOT NULL,
    min_sources integer,
    outlier_band_bps integer,
    max_age_seconds integer,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    reason text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT funding_index_sources_max_age_seconds_check CHECK (((max_age_seconds IS NULL) OR (max_age_seconds >= 1))),
    CONSTRAINT funding_index_sources_min_sources_check CHECK (((min_sources IS NULL) OR (min_sources >= 1))),
    CONSTRAINT funding_index_sources_outlier_band_bps_check CHECK (((outlier_band_bps IS NULL) OR (outlier_band_bps >= 1))),
    CONSTRAINT funding_index_sources_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.funding_params (
    id uuid NOT NULL,
    market_id text NOT NULL,
    version bigint NOT NULL,
    base_component text,
    cap text,
    cadence_seconds integer,
    trim_ratio_bps integer,
    min_samples integer,
    period_seconds integer,
    period_anchor timestamp with time zone,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    reason text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT funding_params_cadence_seconds_check CHECK (((cadence_seconds IS NULL) OR (cadence_seconds >= 1))),
    CONSTRAINT funding_params_min_samples_check CHECK (((min_samples IS NULL) OR (min_samples >= 1))),
    CONSTRAINT funding_params_period_seconds_check CHECK (((period_seconds IS NULL) OR (period_seconds >= 1))),
    CONSTRAINT funding_params_trim_ratio_bps_check CHECK (((trim_ratio_bps IS NULL) OR ((trim_ratio_bps >= 0) AND (trim_ratio_bps < 5000)))),
    CONSTRAINT funding_params_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.funding_period_membership (
    period_id text NOT NULL,
    market_id text NOT NULL,
    member_position_ids text[] NOT NULL,
    frozen_at timestamp with time zone DEFAULT now() NOT NULL,
    member_snapshots jsonb,
    last_attempt_at timestamp with time zone
);

COMMENT ON COLUMN trade.funding_period_membership.member_snapshots IS 'Frozen open-position snapshots at first plan: [{positionId,userId,side,size,entryPrice,marginAsset}]. Null only on pre-0020 rows.';

CREATE TABLE trade.funding_period_rates (
    period_id text NOT NULL,
    rate text NOT NULL,
    frozen_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.funding_period_skips (
    id bigint NOT NULL,
    period_id text NOT NULL,
    market_id text NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT funding_period_skips_reason_ck CHECK ((reason = ANY (ARRAY['no_rate'::text, 'no_positions'::text])))
);

CREATE SEQUENCE trade.funding_period_skips_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.funding_period_skips_id_seq OWNED BY trade.funding_period_skips.id;

CREATE TABLE trade.funding_periods (
    period_id text NOT NULL,
    market_id text NOT NULL,
    leg_count integer DEFAULT 0 NOT NULL,
    settled_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.funding_rate_periods (
    period_id text NOT NULL,
    market_id text NOT NULL,
    period_start timestamp with time zone,
    period_end timestamp with time zone,
    status text NOT NULL,
    code text,
    message text,
    rate text,
    premium text,
    base_component text,
    cap text,
    clamped boolean DEFAULT false NOT NULL,
    params_version bigint,
    inputs jsonb DEFAULT '{}'::jsonb NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    computed_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT funding_rate_periods_shape_ck CHECK ((((status = 'published'::text) AND (rate IS NOT NULL) AND (code IS NULL) AND (period_start IS NOT NULL) AND (period_end IS NOT NULL)) OR ((status <> 'published'::text) AND (rate IS NULL) AND (code IS NOT NULL)))),
    CONSTRAINT funding_rate_periods_status_ck CHECK ((status = ANY (ARRAY['published'::text, 'refused'::text, 'paused'::text])))
);

CREATE TABLE trade.funding_rate_samples (
    market_id text NOT NULL,
    sampled_at timestamp with time zone NOT NULL,
    mark numeric(38,18),
    index_price numeric(38,18),
    gap_reason text,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT funding_rate_samples_gap_ck CHECK ((((mark IS NOT NULL) AND (index_price IS NOT NULL)) = (gap_reason IS NULL))),
    CONSTRAINT funding_rate_samples_positive_ck CHECK ((((mark IS NULL) OR (mark > (0)::numeric)) AND ((index_price IS NULL) OR (index_price > (0)::numeric))))
);

CREATE TABLE trade.funding_shortfalls (
    period_id text NOT NULL,
    market_id text NOT NULL,
    payer_position_id text NOT NULL,
    payee_position_id text NOT NULL,
    reason text NOT NULL,
    shortfall_amount numeric(38,18) NOT NULL,
    recorded_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT funding_shortfalls_reason_check CHECK ((reason = ANY (ARRAY['margin_capped'::text, 'ledger_insufficient_funds'::text]))),
    CONSTRAINT funding_shortfalls_shortfall_amount_check CHECK ((shortfall_amount > (0)::numeric))
);

CREATE TABLE trade.futures_adl_pairs (
    pair_id text NOT NULL,
    ordinal integer NOT NULL,
    bankrupt_position_id uuid NOT NULL,
    bankrupt_user_id uuid NOT NULL,
    candidate_position_id uuid NOT NULL,
    candidate_user_id uuid NOT NULL,
    asset_id text NOT NULL,
    size numeric(38,18) NOT NULL,
    bankruptcy_price numeric(38,18) NOT NULL,
    bankrupt_margin_taken numeric(38,18) NOT NULL,
    bankrupt_initial_taken numeric(38,18) NOT NULL,
    candidate_margin_released numeric(38,18) NOT NULL,
    candidate_initial_released numeric(38,18) NOT NULL,
    candidate_release_sequence integer NOT NULL,
    candidate_profit numeric(38,18) NOT NULL,
    disclosure_event_id text NOT NULL,
    state text DEFAULT 'planned'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_at timestamp with time zone,
    abandoned_at timestamp with time zone,
    CONSTRAINT futures_adl_pairs_abandoned_at_ck CHECK (((state = 'abandoned'::text) = (abandoned_at IS NOT NULL))),
    CONSTRAINT futures_adl_pairs_amounts_ck CHECK (((bankrupt_margin_taken >= (0)::numeric) AND (bankrupt_initial_taken >= (0)::numeric) AND (candidate_margin_released >= (0)::numeric) AND (candidate_initial_released >= (0)::numeric) AND (candidate_profit > (0)::numeric))),
    CONSTRAINT futures_adl_pairs_applied_at_ck CHECK (((state = 'applied'::text) = (applied_at IS NOT NULL))),
    CONSTRAINT futures_adl_pairs_price_ck CHECK ((bankruptcy_price > (0)::numeric)),
    CONSTRAINT futures_adl_pairs_sides_ck CHECK ((bankrupt_position_id <> candidate_position_id)),
    CONSTRAINT futures_adl_pairs_size_ck CHECK ((size > (0)::numeric)),
    CONSTRAINT futures_adl_pairs_state_ck CHECK ((state = ANY (ARRAY['planned'::text, 'applied'::text, 'abandoned'::text])))
);

CREATE TABLE trade.futures_conditional_orders (
    id uuid NOT NULL,
    user_id text NOT NULL,
    market_id uuid NOT NULL,
    position_id uuid,
    client_order_id text NOT NULL,
    kind text NOT NULL,
    side text NOT NULL,
    quantity numeric(38,18) NOT NULL,
    trigger_price numeric(38,18),
    limit_price numeric(38,18),
    trailing_distance numeric(38,18),
    trail_extreme numeric(38,18),
    reduce_only boolean NOT NULL,
    attachment text,
    status text NOT NULL,
    cancel_reason text,
    failure_reason text,
    trigger_key text,
    request_hash text NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    part_leg boolean DEFAULT false NOT NULL,
    trigger_source text DEFAULT 'mark'::text NOT NULL,
    CONSTRAINT futures_conditional_orders_attachment_ck CHECK (((attachment IS NULL) OR (attachment = ANY (ARRAY['take_profit'::text, 'stop_loss'::text])))),
    CONSTRAINT futures_conditional_orders_kind_ck CHECK ((kind = ANY (ARRAY['stop_market'::text, 'stop_limit'::text, 'take_profit'::text, 'trailing_stop'::text]))),
    CONSTRAINT futures_conditional_orders_part_leg_ck CHECK (((NOT part_leg) OR (attachment IS NOT NULL))),
    CONSTRAINT futures_conditional_orders_qty_ck CHECK ((quantity > (0)::numeric)),
    CONSTRAINT futures_conditional_orders_reduce_only_ck CHECK ((reduce_only = true)),
    CONSTRAINT futures_conditional_orders_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT futures_conditional_orders_status_ck CHECK ((status = ANY (ARRAY['armed'::text, 'triggered'::text, 'filled'::text, 'cancelled'::text, 'failed'::text]))),
    CONSTRAINT futures_conditional_orders_trigger_source_ck CHECK ((trigger_source = ANY (ARRAY['mark'::text, 'last'::text])))
);

CREATE TABLE trade.futures_entry_protection (
    id uuid NOT NULL,
    user_id text NOT NULL,
    market_id uuid NOT NULL,
    client_order_id text NOT NULL,
    side text NOT NULL,
    take_profit numeric(38,18),
    stop_loss numeric(38,18),
    request_hash text NOT NULL,
    status text DEFAULT 'waiting'::text NOT NULL,
    armed_quantity numeric(38,18) DEFAULT 0 NOT NULL,
    position_id uuid,
    earlier_quantity numeric(38,18) DEFAULT 0 NOT NULL,
    generation integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT futures_entry_protection_armed_ck CHECK (((armed_quantity >= (0)::numeric) AND (earlier_quantity >= (0)::numeric) AND (earlier_quantity <= armed_quantity))),
    CONSTRAINT futures_entry_protection_generation_ck CHECK ((generation >= 0)),
    CONSTRAINT futures_entry_protection_legs_ck CHECK (((take_profit IS NOT NULL) OR (stop_loss IS NOT NULL))),
    CONSTRAINT futures_entry_protection_prices_ck CHECK ((((take_profit IS NULL) OR (take_profit > (0)::numeric)) AND ((stop_loss IS NULL) OR (stop_loss > (0)::numeric)))),
    CONSTRAINT futures_entry_protection_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT futures_entry_protection_status_ck CHECK ((status = ANY (ARRAY['waiting'::text, 'armed'::text, 'done'::text, 'not_filled'::text, 'no_position'::text, 'not_placed'::text])))
);

CREATE TABLE trade.futures_expiry_schedule (
    version bigint NOT NULL,
    tenors jsonb NOT NULL,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT futures_expiry_schedule_tenors_check CHECK ((jsonb_typeof(tenors) = 'array'::text)),
    CONSTRAINT futures_expiry_schedule_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.futures_fill_waits (
    market_id uuid NOT NULL,
    engine_sequence bigint NOT NULL,
    maker_order_id uuid NOT NULL,
    taker_order_id uuid NOT NULL,
    price numeric(38,18) NOT NULL,
    qty numeric(38,18) NOT NULL,
    reason text NOT NULL,
    attempts integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    retried_at timestamp with time zone,
    settled_at timestamp with time zone,
    CONSTRAINT futures_fill_waits_price_ck CHECK ((price > (0)::numeric)),
    CONSTRAINT futures_fill_waits_qty_ck CHECK ((qty > (0)::numeric))
);

CREATE TABLE trade.futures_mark_samples (
    market_id uuid NOT NULL,
    price numeric(38,18) NOT NULL,
    observed_at timestamp with time zone NOT NULL,
    source text NOT NULL,
    CONSTRAINT futures_mark_samples_price_positive_ck CHECK (((price > (0)::numeric) AND (length(source) > 0)))
);

CREATE TABLE trade.futures_open_requests (
    user_id text NOT NULL,
    market_id uuid NOT NULL,
    client_open_id text NOT NULL,
    reduce_only boolean NOT NULL,
    outcome jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.futures_order_fills (
    fill_key text NOT NULL,
    order_id uuid NOT NULL,
    market_id uuid NOT NULL,
    engine_sequence bigint NOT NULL,
    position_id uuid NOT NULL,
    qty numeric(38,18) NOT NULL,
    price numeric(38,18) NOT NULL,
    amount numeric(38,18) NOT NULL,
    new_filled numeric(38,18) NOT NULL,
    new_adverse numeric(78,0) NOT NULL,
    new_applied numeric(38,18) NOT NULL,
    state text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    applied_at timestamp with time zone,
    kind text DEFAULT 'open'::text NOT NULL,
    realized_pnl numeric(38,18),
    loss_from_margin numeric(38,18),
    loss_from_insurance numeric(38,18),
    loss_unbooked numeric(38,18),
    profit numeric(38,18),
    margin_release numeric(38,18),
    pot_out numeric(38,18),
    initial_out numeric(38,18),
    closes_position boolean,
    liquidation_rung_id uuid,
    fee numeric(38,18) DEFAULT 0 NOT NULL,
    fee_waived numeric(38,18) DEFAULT 0 NOT NULL,
    fee_role text,
    CONSTRAINT futures_order_fills_amount_ck CHECK (((amount >= (0)::numeric) AND (new_applied >= amount))),
    CONSTRAINT futures_order_fills_applied_at_ck CHECK (((state = 'applied'::text) = (applied_at IS NOT NULL))),
    CONSTRAINT futures_order_fills_fee_ck CHECK (((fee >= (0)::numeric) AND (fee_waived >= (0)::numeric) AND ((fee_role IS NULL) OR (fee_role = ANY (ARRAY['maker'::text, 'taker'::text]))) AND ((liquidation_rung_id IS NULL) OR ((fee = (0)::numeric) AND (fee_waived = (0)::numeric))))),
    CONSTRAINT futures_order_fills_kind_ck CHECK ((((kind = 'open'::text) AND (liquidation_rung_id IS NULL) AND (num_nulls(realized_pnl, loss_from_margin, loss_from_insurance, loss_unbooked, profit, margin_release, pot_out, initial_out, closes_position) = 9)) OR ((kind = 'reduce'::text) AND (amount = (0)::numeric) AND (num_nonnulls(realized_pnl, loss_from_margin, loss_from_insurance, loss_unbooked, profit, margin_release, pot_out, initial_out, closes_position) = 9) AND (loss_from_margin >= (0)::numeric) AND (loss_from_insurance >= (0)::numeric) AND (loss_unbooked >= (0)::numeric) AND (profit >= (0)::numeric) AND (margin_release >= (0)::numeric) AND (initial_out >= (0)::numeric) AND (pot_out = ((loss_from_margin + margin_release) + fee)) AND ((profit = (0)::numeric) OR ((loss_from_margin = (0)::numeric) AND (loss_from_insurance = (0)::numeric) AND (loss_unbooked = (0)::numeric))) AND ((liquidation_rung_id IS NOT NULL) OR (realized_pnl = (((profit - loss_from_margin) - loss_from_insurance) - loss_unbooked)))))),
    CONSTRAINT futures_order_fills_price_ck CHECK ((price > (0)::numeric)),
    CONSTRAINT futures_order_fills_qty_ck CHECK ((qty > (0)::numeric)),
    CONSTRAINT futures_order_fills_state_ck CHECK ((state = ANY (ARRAY['pending'::text, 'applied'::text])))
);

CREATE TABLE trade.futures_orders (
    id uuid NOT NULL,
    user_id text NOT NULL,
    market_id uuid NOT NULL,
    client_order_id text NOT NULL,
    side text NOT NULL,
    order_type text NOT NULL,
    qty numeric(38,18) NOT NULL,
    limit_price numeric(38,18) NOT NULL,
    mark_price numeric(38,18) NOT NULL,
    band_low numeric(38,18) NOT NULL,
    band_high numeric(38,18) NOT NULL,
    leverage numeric(8,2) NOT NULL,
    hold_asset text NOT NULL,
    filled_qty numeric(38,18) DEFAULT 0 NOT NULL,
    adverse_num numeric(78,0) DEFAULT 0 NOT NULL,
    applied_amount numeric(38,18) DEFAULT 0 NOT NULL,
    released_amount numeric(38,18) DEFAULT 0 NOT NULL,
    engine_filled_qty numeric(38,18),
    status text DEFAULT 'pending'::text NOT NULL,
    refusal_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    reduce_only boolean DEFAULT false NOT NULL,
    position_id uuid,
    bankruptcy_price numeric(38,18),
    liquidation_rung_id uuid,
    maker_fee_bps numeric(8,0) DEFAULT 0 NOT NULL,
    taker_fee_bps numeric(8,0) DEFAULT 0 NOT NULL,
    fee_charged numeric(38,18) DEFAULT 0 NOT NULL,
    origin text DEFAULT 'user'::text NOT NULL,
    origin_ref text,
    order_label text,
    CONSTRAINT futures_orders_applied_ck CHECK (((applied_amount >= (0)::numeric) AND (released_amount >= (0)::numeric))),
    CONSTRAINT futures_orders_band_ck CHECK (((band_low <= mark_price) AND (mark_price <= band_high))),
    CONSTRAINT futures_orders_engine_filled_ck CHECK (((engine_filled_qty IS NULL) OR ((engine_filled_qty >= (0)::numeric) AND (engine_filled_qty <= qty)))),
    CONSTRAINT futures_orders_fee_ck CHECK (((maker_fee_bps >= (0)::numeric) AND (maker_fee_bps < (10000)::numeric) AND (taker_fee_bps >= (0)::numeric) AND (taker_fee_bps < (10000)::numeric) AND (fee_charged >= (0)::numeric) AND ((NOT reduce_only) OR (fee_charged = (0)::numeric)))),
    CONSTRAINT futures_orders_filled_ck CHECK (((filled_qty >= (0)::numeric) AND (filled_qty <= qty) AND (adverse_num >= (0)::numeric))),
    CONSTRAINT futures_orders_label_ck CHECK (((order_label IS NULL) OR (order_label ~ '^[A-Za-z0-9._:-]{1,36}$'::text))),
    CONSTRAINT futures_orders_leverage_ck CHECK ((leverage > (0)::numeric)),
    CONSTRAINT futures_orders_liquidation_reduce_ck CHECK (((liquidation_rung_id IS NULL) OR reduce_only)),
    CONSTRAINT futures_orders_origin_ck CHECK ((origin = ANY (ARRAY['user'::text, 'stop'::text, 'take_profit'::text, 'stop_loss'::text, 'trailing_stop'::text, 'liquidation'::text, 'reverse'::text]))),
    CONSTRAINT futures_orders_price_ck CHECK (((limit_price > (0)::numeric) AND (mark_price > (0)::numeric) AND (band_low > (0)::numeric))),
    CONSTRAINT futures_orders_qty_ck CHECK ((qty > (0)::numeric)),
    CONSTRAINT futures_orders_reduce_no_hold_ck CHECK (((NOT reduce_only) OR ((applied_amount = (0)::numeric) AND (released_amount = (0)::numeric) AND (adverse_num = (0)::numeric)))),
    CONSTRAINT futures_orders_reduce_target_ck CHECK (((reduce_only AND (position_id IS NOT NULL) AND (bankruptcy_price IS NOT NULL) AND (bankruptcy_price >= (0)::numeric)) OR ((NOT reduce_only) AND (position_id IS NULL) AND (bankruptcy_price IS NULL)))),
    CONSTRAINT futures_orders_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT futures_orders_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'held'::text, 'submitting'::text, 'open'::text, 'filled'::text, 'cancelled'::text, 'rejected'::text, 'refused'::text, 'submit_unknown'::text]))),
    CONSTRAINT futures_orders_type_ck CHECK ((order_type = ANY (ARRAY['limit'::text, 'market'::text])))
);

CREATE TABLE trade.futures_payouts (
    profit_id text NOT NULL,
    position_id uuid NOT NULL,
    user_id text NOT NULL,
    asset_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    state text NOT NULL,
    refusal_code text,
    attempts integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_attempt_at timestamp with time zone,
    paid_at timestamp with time zone,
    CONSTRAINT futures_payouts_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT futures_payouts_paid_at_ck CHECK (((state = 'paid'::text) = (paid_at IS NOT NULL))),
    CONSTRAINT futures_payouts_state_ck CHECK ((state = ANY (ARRAY['pending'::text, 'paid'::text])))
);

CREATE TABLE trade.futures_price_band_changes (
    id uuid NOT NULL,
    market_id uuid NOT NULL,
    band text NOT NULL,
    previous_band text,
    static_band text NOT NULL,
    premium text,
    mark text,
    book_mid text,
    reason text NOT NULL,
    risk_version bigint NOT NULL,
    changed_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.futures_price_band_current (
    market_id uuid NOT NULL,
    band text NOT NULL,
    static_band text NOT NULL,
    premium text,
    mark text,
    book_mid text,
    reason text NOT NULL,
    risk_version bigint NOT NULL,
    checked_at timestamp with time zone NOT NULL,
    changed_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.futures_protection_requests (
    user_id text NOT NULL,
    client_request_id text NOT NULL,
    position_id uuid NOT NULL,
    request_hash text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.futures_reverse_requests (
    id uuid NOT NULL,
    user_id text NOT NULL,
    client_request_id text NOT NULL,
    position_id uuid NOT NULL,
    market_id uuid NOT NULL,
    from_side text NOT NULL,
    size numeric(38,18) NOT NULL,
    leverage numeric(8,2) NOT NULL,
    confirm_tier integer,
    status text DEFAULT 'closing'::text NOT NULL,
    close_order_id uuid,
    open_order_id uuid,
    closed_quantity numeric(38,18),
    opened_quantity numeric(38,18),
    new_position_id uuid,
    refusal_code text,
    open_sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT futures_reverse_requests_side_ck CHECK ((from_side = ANY (ARRAY['long'::text, 'short'::text]))),
    CONSTRAINT futures_reverse_requests_size_ck CHECK (((size > (0)::numeric) AND (leverage > (0)::numeric))),
    CONSTRAINT futures_reverse_requests_status_ck CHECK ((status = ANY (ARRAY['closing'::text, 'opening'::text, 'done'::text, 'opened_part'::text, 'closed_only'::text, 'close_incomplete'::text, 'refused'::text])))
);

CREATE TABLE trade.futures_risk_stops (
    position_id uuid NOT NULL,
    user_id text NOT NULL,
    level numeric(38,18),
    status text NOT NULL,
    generation integer DEFAULT 1 NOT NULL,
    client_request_id text NOT NULL,
    close_client_order_id text,
    fired_ratio numeric(38,18),
    fired_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT futures_risk_stops_armed_level_ck CHECK (((status <> 'armed'::text) OR (level IS NOT NULL))),
    CONSTRAINT futures_risk_stops_level_ck CHECK (((level IS NULL) OR ((level > (0)::numeric) AND (level < (1)::numeric)))),
    CONSTRAINT futures_risk_stops_status_ck CHECK ((status = ANY (ARRAY['armed'::text, 'fired'::text, 'done'::text, 'cleared'::text, 'ended'::text])))
);

CREATE TABLE trade.grid_bot_orders (
    client_order_id text NOT NULL,
    bot_id text NOT NULL,
    level_index integer NOT NULL,
    side text NOT NULL,
    cycle integer NOT NULL,
    order_id text NOT NULL,
    price numeric(38,18) NOT NULL,
    qty numeric(38,18) NOT NULL,
    order_hold numeric(38,18) NOT NULL,
    status text NOT NULL,
    pair_profit numeric(38,18),
    placed_at timestamp with time zone NOT NULL,
    closed_at timestamp with time zone,
    CONSTRAINT grid_bot_orders_key_ck CHECK ((client_order_id ~~ (('grid:'::text || bot_id) || ':%'::text))),
    CONSTRAINT grid_bot_orders_profit_ck CHECK (((pair_profit IS NULL) OR ((side = 'sell'::text) AND (status = 'filled'::text)))),
    CONSTRAINT grid_bot_orders_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT grid_bot_orders_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'filled'::text, 'partial'::text, 'cancelled'::text])))
);

CREATE TABLE trade.grid_bot_reserves (
    reserve_key text NOT NULL,
    bot_id text NOT NULL,
    user_id text NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    held_at timestamp with time zone NOT NULL,
    released_at timestamp with time zone,
    CONSTRAINT grid_bot_reserves_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT grid_bot_reserves_key_ck CHECK ((reserve_key = ('bots.grid.reserve:'::text || bot_id))),
    CONSTRAINT grid_bot_reserves_release_ck CHECK (((released_at IS NULL) OR (released_at >= held_at)))
);

CREATE TABLE trade.grid_bot_top_ups (
    top_up_key text NOT NULL,
    bot_id text NOT NULL,
    user_id text NOT NULL,
    request_id text NOT NULL,
    request_hash text NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    investment_before numeric(38,18) NOT NULL,
    investment_after numeric(38,18) NOT NULL,
    free_before numeric(38,18) NOT NULL,
    applied_at timestamp with time zone NOT NULL,
    CONSTRAINT grid_bot_top_ups_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT grid_bot_top_ups_free_ck CHECK ((free_before >= amount)),
    CONSTRAINT grid_bot_top_ups_investment_ck CHECK ((investment_after = (investment_before + amount))),
    CONSTRAINT grid_bot_top_ups_key_ck CHECK ((top_up_key = ((('bots.grid.topup:'::text || bot_id) || ':'::text) || request_id)))
);

CREATE TABLE trade.grid_bot_withdrawals (
    withdrawal_key text NOT NULL,
    bot_id text NOT NULL,
    user_id text NOT NULL,
    request_id text NOT NULL,
    request_hash text NOT NULL,
    asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    profit_before numeric(38,18) NOT NULL,
    profit_after numeric(38,18) NOT NULL,
    reserve_before numeric(38,18) NOT NULL,
    reserve_after numeric(38,18) NOT NULL,
    daily_cap numeric(38,18) NOT NULL,
    cap_withdrawn_today numeric(38,18) NOT NULL,
    cap_remaining numeric(38,18) NOT NULL,
    step_up_event_id text NOT NULL,
    applied_at timestamp with time zone NOT NULL,
    CONSTRAINT grid_bot_withdrawals_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT grid_bot_withdrawals_cap_ck CHECK (((cap_remaining >= (0)::numeric) AND ((cap_withdrawn_today + cap_remaining) = daily_cap))),
    CONSTRAINT grid_bot_withdrawals_key_ck CHECK ((withdrawal_key = ((('bots.grid.withdraw:'::text || bot_id) || ':'::text) || request_id))),
    CONSTRAINT grid_bot_withdrawals_profit_ck CHECK (((profit_after >= (0)::numeric) AND (profit_before = (profit_after + amount)))),
    CONSTRAINT grid_bot_withdrawals_reserve_ck CHECK (((reserve_after > (0)::numeric) AND (reserve_before = (reserve_after + amount))))
);

CREATE TABLE trade.grid_bots (
    bot_id text NOT NULL,
    user_id text NOT NULL,
    client_request_id text NOT NULL,
    request_hash text NOT NULL,
    market_id text NOT NULL,
    symbol text NOT NULL,
    base_asset text NOT NULL,
    quote_asset text NOT NULL,
    lower_price numeric(38,18) NOT NULL,
    upper_price numeric(38,18) NOT NULL,
    grid_count integer NOT NULL,
    investment numeric(38,18) NOT NULL,
    levels jsonb NOT NULL,
    status text NOT NULL,
    status_reason text,
    place_grant jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    reinit_count integer DEFAULT 0 NOT NULL,
    exit_below numeric(38,18),
    exit_above numeric(38,18),
    CONSTRAINT grid_bots_bounds_ck CHECK (((lower_price > (0)::numeric) AND (lower_price < upper_price))),
    CONSTRAINT grid_bots_count_ck CHECK ((grid_count >= 2)),
    CONSTRAINT grid_bots_exits_ck CHECK ((((exit_below IS NULL) OR (exit_below > (0)::numeric)) AND ((exit_above IS NULL) OR (exit_above > (0)::numeric)) AND ((exit_below IS NULL) OR (exit_above IS NULL) OR (exit_below < exit_above)))),
    CONSTRAINT grid_bots_investment_ck CHECK ((investment > (0)::numeric)),
    CONSTRAINT grid_bots_status_ck CHECK ((status = ANY (ARRAY['initializing'::text, 'running'::text, 'paused_range'::text, 'initialization_failed'::text, 'stopped'::text])))
);

CREATE TABLE trade.history_book_snapshots (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    market_id uuid NOT NULL,
    symbol text NOT NULL,
    sequence bigint NOT NULL,
    captured_at timestamp with time zone NOT NULL,
    bids jsonb NOT NULL,
    asks jsonb NOT NULL
);

CREATE TABLE trade.history_corrections (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dataset_id uuid NOT NULL,
    sequence_from bigint NOT NULL,
    sequence_to bigint NOT NULL,
    reason text NOT NULL,
    superseding_dataset_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT history_corrections_seq_order_ck CHECK ((sequence_from <= sequence_to))
);

CREATE TABLE trade.history_datasets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dataset_key text NOT NULL,
    market_id uuid,
    symbol text NOT NULL,
    kind text NOT NULL,
    day text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    window_end timestamp with time zone NOT NULL,
    schema_version text NOT NULL,
    row_count integer NOT NULL,
    byte_length integer NOT NULL,
    sha256 text NOT NULL,
    first_sequence bigint,
    last_sequence bigint,
    completeness_pct numeric(5,2) NOT NULL,
    gaps jsonb DEFAULT '[]'::jsonb NOT NULL,
    provenance text NOT NULL,
    payload_gzip bytea NOT NULL,
    generated_at timestamp with time zone DEFAULT now() NOT NULL,
    venue_id text,
    CONSTRAINT history_datasets_byte_length_check CHECK ((byte_length >= 0)),
    CONSTRAINT history_datasets_day_check CHECK ((day ~ '^\d{4}-\d{2}-\d{2}$'::text)),
    CONSTRAINT history_datasets_kind_check CHECK ((kind = ANY (ARRAY['trades'::text, 'candles'::text, 'book_snapshots'::text]))),
    CONSTRAINT history_datasets_one_source_ck CHECK (((market_id IS NULL) <> (venue_id IS NULL))),
    CONSTRAINT history_datasets_row_count_check CHECK ((row_count >= 0)),
    CONSTRAINT history_datasets_sha256_check CHECK ((sha256 ~ '^[0-9a-f]{64}$'::text))
);

CREATE TABLE trade.history_venue_book_snapshots (
    sequence bigint NOT NULL,
    venue_id text NOT NULL,
    symbol text NOT NULL,
    captured_at timestamp with time zone NOT NULL,
    bids jsonb NOT NULL,
    asks jsonb NOT NULL
);

CREATE SEQUENCE trade.history_venue_book_snapshots_sequence_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.history_venue_book_snapshots_sequence_seq OWNED BY trade.history_venue_book_snapshots.sequence;

CREATE TABLE trade.history_venue_gaps (
    venue_id text NOT NULL,
    symbol text NOT NULL,
    after_sequence bigint NOT NULL,
    before_sequence bigint NOT NULL,
    found_at timestamp with time zone NOT NULL,
    CONSTRAINT history_venue_gaps_order_ck CHECK ((after_sequence < before_sequence))
);

CREATE TABLE trade.history_venue_prints (
    sequence bigint NOT NULL,
    venue_id text NOT NULL,
    symbol text NOT NULL,
    trade_id text NOT NULL,
    price numeric NOT NULL,
    qty numeric NOT NULL,
    taker_side text,
    traded_at timestamp with time zone NOT NULL,
    read_at timestamp with time zone NOT NULL,
    CONSTRAINT history_venue_prints_price_check CHECK ((price > (0)::numeric)),
    CONSTRAINT history_venue_prints_qty_check CHECK ((qty > (0)::numeric)),
    CONSTRAINT history_venue_prints_taker_side_check CHECK ((taker_side = ANY (ARRAY['buy'::text, 'sell'::text])))
);

CREATE SEQUENCE trade.history_venue_prints_sequence_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.history_venue_prints_sequence_seq OWNED BY trade.history_venue_prints.sequence;

CREATE TABLE trade.history_venue_reads (
    venue_id text NOT NULL,
    symbol text NOT NULL,
    day text NOT NULL,
    reads integer NOT NULL,
    unbroken integer NOT NULL,
    CONSTRAINT history_venue_reads_check CHECK (((unbroken >= 0) AND (unbroken <= reads))),
    CONSTRAINT history_venue_reads_day_check CHECK ((day ~ '^\d{4}-\d{2}-\d{2}$'::text)),
    CONSTRAINT history_venue_reads_reads_check CHECK ((reads >= 0))
);

CREATE TABLE trade.launch_liquidity_plans (
    market_id uuid NOT NULL,
    version bigint NOT NULL,
    state text NOT NULL,
    makers jsonb NOT NULL,
    max_spread_bps integer NOT NULL,
    min_depth numeric(38,18) NOT NULL,
    depth_band_bps integer NOT NULL,
    min_uptime_pct numeric(7,4) NOT NULL,
    inventory_min numeric(38,18) NOT NULL,
    inventory_max numeric(38,18) NOT NULL,
    exit_review_date date NOT NULL,
    exit_uptime_below_pct numeric(7,4) NOT NULL,
    exit_spread_above_bps integer NOT NULL,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT launch_liquidity_plans_check CHECK ((inventory_min <= inventory_max)),
    CONSTRAINT launch_liquidity_plans_depth_band_bps_check CHECK ((depth_band_bps > 0)),
    CONSTRAINT launch_liquidity_plans_exit_spread_above_bps_check CHECK ((exit_spread_above_bps > 0)),
    CONSTRAINT launch_liquidity_plans_exit_uptime_below_pct_check CHECK (((exit_uptime_below_pct > (0)::numeric) AND (exit_uptime_below_pct <= (100)::numeric))),
    CONSTRAINT launch_liquidity_plans_makers_check CHECK (((jsonb_typeof(makers) = 'array'::text) AND (jsonb_array_length(makers) > 0))),
    CONSTRAINT launch_liquidity_plans_max_spread_bps_check CHECK ((max_spread_bps > 0)),
    CONSTRAINT launch_liquidity_plans_min_depth_check CHECK ((min_depth > (0)::numeric)),
    CONSTRAINT launch_liquidity_plans_min_uptime_pct_check CHECK (((min_uptime_pct > (0)::numeric) AND (min_uptime_pct <= (100)::numeric))),
    CONSTRAINT launch_liquidity_plans_state_check CHECK ((state = ANY (ARRAY['draft'::text, 'approved'::text, 'active'::text, 'exited'::text]))),
    CONSTRAINT launch_liquidity_plans_version_check CHECK ((version > 0))
);

CREATE TABLE trade.liquidation_attempts (
    liquidation_id text NOT NULL,
    position_id uuid,
    done_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.liquidation_rungs (
    rung_id uuid NOT NULL,
    position_id text NOT NULL,
    liquidation_id text NOT NULL,
    kind text NOT NULL,
    from_size numeric NOT NULL,
    from_margin numeric NOT NULL,
    plan jsonb NOT NULL,
    state text DEFAULT 'planned'::text NOT NULL,
    margin_drift numeric DEFAULT 0 NOT NULL,
    plan_version integer DEFAULT 0 NOT NULL,
    announced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT liquidation_rungs_kind_ck CHECK ((kind = ANY (ARRAY['partial'::text, 'closing'::text, 'matched'::text]))),
    CONSTRAINT liquidation_rungs_state_ck CHECK ((state = ANY (ARRAY['planned'::text, 'posted'::text, 'applied'::text, 'abandoned'::text, 'resolved'::text])))
);

CREATE TABLE trade.maker_clawbacks (
    id uuid NOT NULL,
    period text NOT NULL,
    account_id uuid NOT NULL,
    market_id uuid,
    amount numeric(38,18) NOT NULL,
    asset text NOT NULL,
    state text NOT NULL,
    finding_ref text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT maker_clawbacks_amount_check CHECK ((amount > (0)::numeric)),
    CONSTRAINT maker_clawbacks_state_check CHECK ((state = ANY (ARRAY['pending'::text, 'posted'::text])))
);

CREATE TABLE trade.maker_programme_members (
    account_id uuid NOT NULL,
    version bigint NOT NULL,
    tier text NOT NULL,
    status text NOT NULL,
    conflict_declaration text NOT NULL,
    terms_version bigint NOT NULL,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT maker_programme_members_conflict_declaration_check CHECK ((length(btrim(conflict_declaration)) > 0)),
    CONSTRAINT maker_programme_members_status_check CHECK ((status = ANY (ARRAY['active'::text, 'suspended'::text, 'exited'::text]))),
    CONSTRAINT maker_programme_members_version_check CHECK ((version > 0))
);

CREATE TABLE trade.maker_programme_terms (
    version bigint NOT NULL,
    tiers jsonb NOT NULL,
    max_spread_bps integer NOT NULL,
    min_depth numeric(38,18) NOT NULL,
    min_uptime_pct numeric(7,4) NOT NULL,
    cancel_to_fill_ceiling numeric(38,18) NOT NULL,
    clawback_window_days integer NOT NULL,
    equal_access_criteria text NOT NULL,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT maker_programme_terms_cancel_to_fill_ceiling_check CHECK ((cancel_to_fill_ceiling > (0)::numeric)),
    CONSTRAINT maker_programme_terms_clawback_window_days_check CHECK ((clawback_window_days > 0)),
    CONSTRAINT maker_programme_terms_equal_access_criteria_check CHECK ((length(btrim(equal_access_criteria)) > 0)),
    CONSTRAINT maker_programme_terms_max_spread_bps_check CHECK ((max_spread_bps > 0)),
    CONSTRAINT maker_programme_terms_min_depth_check CHECK ((min_depth > (0)::numeric)),
    CONSTRAINT maker_programme_terms_min_uptime_pct_check CHECK (((min_uptime_pct > (0)::numeric) AND (min_uptime_pct <= (100)::numeric))),
    CONSTRAINT maker_programme_terms_tiers_check CHECK (((jsonb_typeof(tiers) = 'array'::text) AND (jsonb_array_length(tiers) > 0))),
    CONSTRAINT maker_programme_terms_version_check CHECK ((version > 0))
);

CREATE TABLE trade.market_lifecycle_evidence (
    evidence_id text NOT NULL,
    market_id uuid,
    evidence_kind text NOT NULL,
    transition jsonb,
    correction jsonb,
    causal_predecessor_id text,
    reconciliation_key text,
    observed_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    publication jsonb,
    CONSTRAINT market_lifecycle_evidence_kind_ck CHECK ((evidence_kind = ANY (ARRAY['TRANSITION'::text, 'CORRECTION'::text, 'AUTHORITY_DOSSIER'::text]))),
    CONSTRAINT market_lifecycle_evidence_payload_ck CHECK ((((evidence_kind = 'TRANSITION'::text) AND (transition IS NOT NULL) AND (correction IS NULL) AND (publication IS NULL)) OR ((evidence_kind = 'CORRECTION'::text) AND (transition IS NULL) AND (correction IS NOT NULL) AND (publication IS NULL)) OR ((evidence_kind = 'AUTHORITY_DOSSIER'::text) AND (transition IS NULL) AND (correction IS NULL) AND (publication IS NOT NULL)))),
    CONSTRAINT market_lifecycle_evidence_predecessor_ck CHECK ((length(TRIM(BOTH FROM causal_predecessor_id)) > 0))
);

CREATE TABLE trade.market_status_history_origin (
    id integer NOT NULL,
    history_starts_at timestamp with time zone NOT NULL,
    CONSTRAINT market_status_history_origin_id_check CHECK ((id = 1))
);

CREATE TABLE trade.market_status_transitions (
    id uuid NOT NULL,
    market_id uuid NOT NULL,
    from_status text NOT NULL,
    to_status text NOT NULL,
    operator_id text,
    approver_id text,
    reason text NOT NULL,
    occurred_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.markets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    symbol text NOT NULL,
    base_asset text NOT NULL,
    quote_asset text NOT NULL,
    kind trade.market_kind DEFAULT 'spot'::trade.market_kind NOT NULL,
    tick_size numeric(38,18) NOT NULL,
    lot_size numeric(38,18) NOT NULL,
    min_qty numeric(38,18) NOT NULL,
    max_qty numeric(38,18),
    min_notional numeric(38,18) NOT NULL,
    status trade.market_status DEFAULT 'pending'::trade.market_status NOT NULL,
    maker_bps numeric(8,0) NOT NULL,
    taker_bps numeric(8,0) NOT NULL,
    listed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    asset_class trade.asset_class DEFAULT 'crypto'::trade.asset_class NOT NULL,
    quote_unit trade.instrument_unit DEFAULT 'unit'::trade.instrument_unit NOT NULL,
    unit_size numeric(38,18) DEFAULT 1 NOT NULL,
    pip_size numeric(38,18),
    schedule trade.trading_schedule DEFAULT 'crypto-24x7'::trade.trading_schedule NOT NULL,
    planes text[] DEFAULT ARRAY['fiat'::text] NOT NULL,
    display_name text DEFAULT ''::text NOT NULL,
    paper boolean DEFAULT false NOT NULL,
    option_type trade.option_type,
    option_style trade.option_style,
    option_strike numeric(38,18),
    option_expiry_at timestamp with time zone,
    settlement_fixing text,
    futures_contract_style trade.futures_contract_style,
    futures_expiry_at timestamp with time zone,
    futures_settlement_fixing text,
    test boolean DEFAULT false NOT NULL,
    test_fixture jsonb,
    contract_size numeric(38,18),
    futures_family trade.futures_family,
    futures_settle_asset text,
    delists_at timestamp with time zone,
    opening_window_ends_at timestamp with time zone,
    zone text,
    zone_order_cap numeric(38,18),
    CONSTRAINT markets_active_listed_ck CHECK (((status <> 'active'::trade.market_status) OR (listed_at IS NOT NULL))),
    CONSTRAINT markets_contract_size_positive_ck CHECK (((contract_size IS NULL) OR (contract_size > (0)::numeric))),
    CONSTRAINT markets_dated_futures_terms_ck CHECK ((((kind <> 'futures'::trade.market_kind) AND (futures_contract_style IS NULL) AND (futures_expiry_at IS NULL) AND (futures_settlement_fixing IS NULL)) OR ((kind = 'futures'::trade.market_kind) AND ((((futures_contract_style IS NULL) OR (futures_contract_style = 'perpetual'::trade.futures_contract_style)) AND (futures_expiry_at IS NULL) AND (futures_settlement_fixing IS NULL)) OR ((futures_contract_style = 'dated'::trade.futures_contract_style) AND (futures_expiry_at IS NOT NULL) AND (futures_settlement_fixing IS NOT NULL) AND (length(btrim(futures_settlement_fixing)) > 0)))))),
    CONSTRAINT markets_delists_at_ck CHECK (((delists_at IS NULL) OR (status = 'delisted'::trade.market_status))),
    CONSTRAINT markets_display_name_present_ck CHECK ((length(display_name) > 0)),
    CONSTRAINT markets_distinct_assets_ck CHECK ((base_asset <> quote_asset)),
    CONSTRAINT markets_dust_free_ck CHECK (((tick_size * lot_size) >= 0.000000000000000001)),
    CONSTRAINT markets_fee_bounds_ck CHECK (((maker_bps >= (0)::numeric) AND (maker_bps < (10000)::numeric) AND (taker_bps >= (0)::numeric) AND (taker_bps < (10000)::numeric))),
    CONSTRAINT markets_futures_family_terms_ck CHECK ((((kind <> 'futures'::trade.market_kind) AND (futures_family IS NULL) AND (futures_settle_asset IS NULL)) OR ((kind = 'futures'::trade.market_kind) AND (((futures_family IS NULL) AND (futures_settle_asset IS NULL)) OR ((futures_family IS NOT NULL) AND (futures_settle_asset IS NOT NULL) AND (length(btrim(futures_settle_asset)) > 0)))))),
    CONSTRAINT markets_hours_match_class_ck CHECK (((asset_class = 'crypto'::trade.asset_class) = (schedule = 'crypto-24x7'::trade.trading_schedule))),
    CONSTRAINT markets_increments_positive_ck CHECK (((tick_size > (0)::numeric) AND (lot_size > (0)::numeric) AND (min_qty > (0)::numeric) AND (min_notional > (0)::numeric))),
    CONSTRAINT markets_options_terms_ck CHECK ((((kind <> 'options'::trade.market_kind) AND (option_type IS NULL) AND (option_style IS NULL) AND (option_strike IS NULL) AND (option_expiry_at IS NULL) AND (settlement_fixing IS NULL)) OR ((kind = 'options'::trade.market_kind) AND (option_type IS NOT NULL) AND (option_style = 'european'::trade.option_style) AND (option_strike IS NOT NULL) AND (option_strike > (0)::numeric) AND (option_expiry_at IS NOT NULL) AND (settlement_fixing IS NOT NULL) AND (length(btrim(settlement_fixing)) > 0)))),
    CONSTRAINT markets_pip_matches_class_ck CHECK ((((asset_class = 'crypto'::trade.asset_class) AND (pip_size IS NULL)) OR ((asset_class <> 'crypto'::trade.asset_class) AND (pip_size > (0)::numeric)))),
    CONSTRAINT markets_planes_valid_ck CHECK (((array_length(planes, 1) >= 1) AND (planes <@ ARRAY['fiat'::text, 'protocol'::text]))),
    CONSTRAINT markets_qty_range_ck CHECK (((max_qty IS NULL) OR (max_qty >= min_qty))),
    CONSTRAINT markets_test_fixture_ck CHECK ((((test = false) AND (test_fixture IS NULL)) OR ((test = true) AND (test_fixture IS NOT NULL)))),
    CONSTRAINT markets_test_schedule_only_test_ck CHECK ((((schedule)::text <> 'test-sunday-minute'::text) OR (test = true))),
    CONSTRAINT markets_unit_size_positive_ck CHECK ((unit_size > (0)::numeric)),
    CONSTRAINT markets_zone_ck CHECK (((zone IS NULL) OR (zone = 'higher_risk'::text))),
    CONSTRAINT markets_zone_order_cap_ck CHECK (((zone_order_cap IS NULL) OR ((zone IS NOT NULL) AND (zone_order_cap > (0)::numeric))))
);

COMMENT ON COLUMN trade.markets.paper IS 'true = paper/simulated market; placeOrder must never post orderHold or tradeFill to the real ledger';

COMMENT ON COLUMN trade.markets.option_type IS 'call|put when kind=options; NULL otherwise. Part of European contract identity.';

COMMENT ON COLUMN trade.markets.option_style IS 'european only in v1 when kind=options; NULL otherwise.';

COMMENT ON COLUMN trade.markets.option_strike IS 'Strike in quote units (scaled decimal) when kind=options; NULL otherwise.';

COMMENT ON COLUMN trade.markets.option_expiry_at IS 'European expiry instant (UTC) when kind=options; NULL otherwise.';

COMMENT ON COLUMN trade.markets.settlement_fixing IS 'Opaque D7 fixing config id stamped at list time. Empty env refuses listing; this column is never a fabricated oracle price.';

COMMENT ON COLUMN trade.markets.futures_contract_style IS 'perpetual|dated when kind=futures; NULL otherwise. Never inferred from symbol text.';

COMMENT ON COLUMN trade.markets.futures_expiry_at IS 'Last-trade / expiry instant (UTC) when style=dated; NULL on perpetuals and non-futures.';

COMMENT ON COLUMN trade.markets.futures_settlement_fixing IS 'Opaque owner fixing config id stamped at dated list time. Empty env refuses dated listing; this column is never a fabricated settlement price.';

COMMENT ON COLUMN trade.markets.futures_family IS 'linear|inverse when kind=futures; NULL otherwise. Inverse is refused at the listing door until the owner publishes the inverse P&L formula.';

COMMENT ON COLUMN trade.markets.futures_settle_asset IS 'Asset a futures market settles in; NULL on non-futures. Linear rows settle in quote_asset unless an owner-configured settle asset is stamped.';

COMMENT ON CONSTRAINT markets_dated_futures_terms_ck ON trade.markets IS 'kind=futures dated requires expiry + non-empty futures_settlement_fixing; perpetuals and non-futures carry none. Blocks half-listed dated futures.';

COMMENT ON CONSTRAINT markets_futures_family_terms_ck ON trade.markets IS 'Non-futures carry no family or settle asset; a futures row carries both or neither. Blocks half-stamped contract terms.';

COMMENT ON CONSTRAINT markets_options_terms_ck ON trade.markets IS 'kind=options requires complete European terms + non-empty settlement_fixing; non-options must carry none. Blocks half-listed options.';

CREATE TABLE trade.oco_leg_end (
    parent_id uuid NOT NULL,
    leg text NOT NULL,
    remaining_qty numeric(38,18) NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oco_leg_end_leg_ck CHECK ((leg = ANY (ARRAY['tp'::text, 'sl'::text]))),
    CONSTRAINT oco_leg_end_remaining_ck CHECK ((remaining_qty >= (0)::numeric))
);

CREATE TABLE trade.operation_intents (
    user_id uuid NOT NULL,
    business_id text NOT NULL,
    intent jsonb NOT NULL,
    payload jsonb NOT NULL,
    identity_requested boolean DEFAULT true NOT NULL,
    decision jsonb,
    admission jsonb,
    prepared_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT operation_intents_identity_requested_check CHECK (identity_requested)
);

CREATE TABLE trade.operator_audit (
    id uuid NOT NULL,
    kind text NOT NULL,
    operator_id text NOT NULL,
    account_id text,
    object_id text NOT NULL,
    approver_id text,
    reason text,
    occurred_at timestamp with time zone NOT NULL,
    detail jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE trade.operator_export_jobs (
    id uuid NOT NULL,
    client_request_id text NOT NULL,
    kind text NOT NULL,
    filters jsonb NOT NULL,
    csv text NOT NULL,
    row_count integer NOT NULL,
    operator_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT operator_export_jobs_kind_check CHECK ((kind = ANY (ARRAY['orders'::text, 'fills'::text, 'positions'::text]))),
    CONSTRAINT operator_export_jobs_row_count_check CHECK ((row_count >= 0))
);

CREATE TABLE trade.operator_mm_seed (
    id uuid NOT NULL,
    market_id uuid NOT NULL,
    version bigint NOT NULL,
    enabled boolean NOT NULL,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    half_spread_bps integer,
    step_bps integer,
    levels integer,
    qty_per_level numeric(38,18),
    mid_source text,
    configured_mid numeric(38,18),
    CONSTRAINT operator_mm_seed_configured_mid_check CHECK (((configured_mid IS NULL) OR (configured_mid > (0)::numeric))),
    CONSTRAINT operator_mm_seed_half_spread_bps_check CHECK (((half_spread_bps IS NULL) OR (half_spread_bps > 0))),
    CONSTRAINT operator_mm_seed_levels_check CHECK (((levels IS NULL) OR ((levels >= 1) AND (levels <= 20)))),
    CONSTRAINT operator_mm_seed_mid_source_check CHECK (((mid_source IS NULL) OR (mid_source = ANY (ARRAY['configured'::text, 'venue'::text])))),
    CONSTRAINT operator_mm_seed_qty_per_level_check CHECK (((qty_per_level IS NULL) OR (qty_per_level > (0)::numeric))),
    CONSTRAINT operator_mm_seed_step_bps_check CHECK (((step_bps IS NULL) OR (step_bps > 0))),
    CONSTRAINT operator_mm_seed_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.operator_premarket_params (
    id uuid NOT NULL,
    market_id uuid NOT NULL,
    version bigint NOT NULL,
    flat_funding_rate numeric(38,18),
    mark_clamp_bps integer,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    reason text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT operator_premarket_params_mark_clamp_bps_check CHECK (((mark_clamp_bps IS NULL) OR (mark_clamp_bps > 0))),
    CONSTRAINT operator_premarket_params_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.operator_reconcile_sweeps (
    id uuid NOT NULL,
    client_request_id text NOT NULL,
    occurred_at timestamp with time zone NOT NULL,
    result jsonb NOT NULL
);

CREATE TABLE trade.operator_requests (
    client_request_id text NOT NULL,
    kind text NOT NULL,
    fingerprint text NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL
);

CREATE TABLE trade.operator_risk_limits (
    id uuid NOT NULL,
    market_id uuid NOT NULL,
    version bigint NOT NULL,
    collar text,
    fat_finger text,
    slippage_cap text,
    throttle text,
    circuit_breaker text,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    reason text NOT NULL,
    approval_id text NOT NULL,
    created_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    oi_limit text,
    oi_share_bps text,
    price_range_max text,
    price_range_trigger text,
    price_range_cadence_seconds text,
    min_notional text,
    CONSTRAINT operator_risk_limits_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.operator_sweep_sightings (
    order_id uuid NOT NULL,
    first_seen_at timestamp with time zone NOT NULL,
    sweep_request_id text NOT NULL
);

CREATE TABLE trade.order_bracket_intent (
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    take_profit numeric(38,18) NOT NULL,
    stop_loss numeric(38,18),
    exit_order_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    grant_claims jsonb,
    grant_expires_at timestamp with time zone,
    kind text DEFAULT 'bracket'::text NOT NULL,
    CONSTRAINT order_bracket_intent_grant_ck CHECK (((grant_claims IS NULL) = (grant_expires_at IS NULL))),
    CONSTRAINT order_bracket_intent_kind_ck CHECK ((((kind = 'bracket'::text) AND (take_profit > (0)::numeric) AND (stop_loss IS NOT NULL) AND (stop_loss > (0)::numeric)) OR ((kind = 'oto'::text) AND (take_profit > (0)::numeric) AND (stop_loss IS NULL))))
);

CREATE TABLE trade.order_events (
    id bigint NOT NULL,
    order_id uuid NOT NULL,
    parent_id text,
    kind text NOT NULL,
    quantity numeric(38,18),
    price numeric(38,18),
    code text NOT NULL,
    at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_events_kind_ck CHECK ((kind = ANY (ARRAY['ack'::text, 'reject'::text, 'rest'::text, 'amend'::text, 'cancel'::text, 'partial'::text, 'fill'::text, 'expire'::text])))
);

CREATE SEQUENCE trade.order_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.order_events_id_seq OWNED BY trade.order_events.id;

CREATE TABLE trade.order_iceberg_display (
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    display_qty numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_iceberg_display_positive_ck CHECK ((display_qty > (0)::numeric))
);

CREATE TABLE trade.order_oco_intent (
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    take_profit numeric(38,18) NOT NULL,
    stop_loss numeric(38,18) NOT NULL,
    stop_loss_limit numeric(38,18),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT order_oco_intent_positive_ck CHECK (((take_profit > (0)::numeric) AND (stop_loss > (0)::numeric) AND ((stop_loss_limit IS NULL) OR (stop_loss_limit > (0)::numeric))))
);

CREATE TABLE trade.order_replace_requests (
    user_id uuid NOT NULL,
    market_id uuid NOT NULL,
    client_order_id text NOT NULL,
    original_order_id uuid NOT NULL,
    request_hash text NOT NULL,
    replacement_order_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.order_stop_trigger (
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    stop_price numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    triggered_at timestamp with time zone,
    trigger_reference numeric(38,18),
    trigger_by text,
    trigger_sequence bigint,
    kind text DEFAULT 'stop_limit'::text NOT NULL,
    CONSTRAINT order_stop_trigger_fired_ck CHECK ((((triggered_at IS NULL) AND (trigger_reference IS NULL) AND (trigger_by IS NULL) AND (trigger_sequence IS NULL)) OR ((triggered_at IS NOT NULL) AND (trigger_reference > (0)::numeric) AND (trigger_by = ANY (ARRAY['last'::text, 'mark'::text, 'index'::text])) AND (trigger_sequence IS NOT NULL)))),
    CONSTRAINT order_stop_trigger_kind_ck CHECK ((kind = ANY (ARRAY['stop_limit'::text, 'stop'::text]))),
    CONSTRAINT order_stop_trigger_positive_ck CHECK ((stop_price > (0)::numeric))
);

CREATE TABLE trade.orders (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    sub_account_id uuid,
    market_id uuid NOT NULL,
    client_order_id text,
    side trade.order_side NOT NULL,
    type trade.order_type NOT NULL,
    price numeric(38,18),
    qty numeric(38,18) NOT NULL,
    filled_qty numeric(38,18) DEFAULT 0 NOT NULL,
    status trade.order_status DEFAULT 'pending'::trade.order_status NOT NULL,
    tif trade.time_in_force DEFAULT 'GTC'::trade.time_in_force NOT NULL,
    hold_asset text NOT NULL,
    hold_amount numeric(38,18) NOT NULL,
    fee_discount_bps numeric(8,0) DEFAULT 0 NOT NULL,
    protection_price numeric(38,18),
    engine_sequence integer,
    reject_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    seeded boolean DEFAULT false NOT NULL,
    lifecycle_proof jsonb,
    replacement_of uuid,
    replacement_request_hash text,
    engine_version integer DEFAULT 1 NOT NULL,
    amend_released numeric(38,18) DEFAULT 0 NOT NULL,
    session_id text,
    api_key_id text,
    recovery_reason text,
    reconciliation_key text,
    tag text,
    fee_tier text DEFAULT 'regular'::text NOT NULL,
    tier_volume boolean DEFAULT true NOT NULL,
    fee_currency text,
    fee_ifc_discount_bps integer,
    engine_left_qty numeric(38,18),
    engine_absent_at_cancel boolean DEFAULT false NOT NULL,
    engine_absent_since timestamp with time zone,
    engine_request jsonb,
    engine_left_reason text,
    close_retried_at timestamp with time zone,
    hold_checked_at timestamp with time zone,
    hold_stranded_at timestamp with time zone,
    CONSTRAINT orders_amend_released_ck CHECK (((amend_released >= (0)::numeric) AND (amend_released <= hold_amount))),
    CONSTRAINT orders_discount_bounds_ck CHECK (((fee_discount_bps >= (0)::numeric) AND (fee_discount_bps < (10000)::numeric))),
    CONSTRAINT orders_engine_left_qty_check CHECK (((engine_left_qty IS NULL) OR (engine_left_qty >= (0)::numeric))),
    CONSTRAINT orders_engine_version_ck CHECK ((engine_version >= 1)),
    CONSTRAINT orders_hold_non_negative_ck CHECK ((hold_amount >= (0)::numeric)),
    CONSTRAINT orders_not_overfilled_ck CHECK ((filled_qty <= qty)),
    CONSTRAINT orders_price_shape_ck CHECK ((((type = 'limit'::trade.order_type) AND (price IS NOT NULL) AND (price > (0)::numeric)) OR ((type = 'market'::trade.order_type) AND (price IS NULL)))),
    CONSTRAINT orders_qty_positive_ck CHECK (((qty > (0)::numeric) AND (filled_qty >= (0)::numeric))),
    CONSTRAINT orders_recovery_evidence_ck CHECK ((((status = 'recovery_required'::trade.order_status) AND (recovery_reason IS NOT NULL) AND (reconciliation_key IS NOT NULL)) OR (status <> 'recovery_required'::trade.order_status))),
    CONSTRAINT orders_replacement_hash_ck CHECK ((((replacement_of IS NULL) AND (replacement_request_hash IS NULL)) OR ((replacement_of IS NOT NULL) AND (replacement_request_hash IS NOT NULL)))),
    CONSTRAINT orders_tag_check CHECK (((tag IS NULL) OR ((char_length(tag) >= 1) AND (char_length(tag) <= 16))))
);

COMMENT ON COLUMN trade.orders.seeded IS 'true = seed/mm liquidity order; excluded from public 24h / real-activity volume (SD-3)';

COMMENT ON COLUMN trade.orders.session_id IS 'Signed principal sid at place. Null on pre-R-auth rows; writers refuse blank rather than invent.';

COMMENT ON COLUMN trade.orders.api_key_id IS 'Signed principal kid (API key) at place, or house-mm for seed. Null on pre-R-auth rows.';

COMMENT ON CONSTRAINT orders_hold_non_negative_ck ON trade.orders IS 'hold_amount >= 0; zero is paper/sim only (no ledger post). Live placeOrder still posts hold_amount > 0.';

CREATE TABLE trade.otc_desk_quotes (
    quote_id text NOT NULL,
    user_id text NOT NULL,
    lifecycle trade.otc_quote_lifecycle NOT NULL,
    side text NOT NULL,
    base_asset text NOT NULL,
    quote_asset text NOT NULL,
    qty numeric(38,18) NOT NULL,
    mid_price numeric(38,18) NOT NULL,
    quoted_price numeric(38,18) NOT NULL,
    mid_notional numeric(38,18) NOT NULL,
    user_notional numeric(38,18) NOT NULL,
    spread_bps integer NOT NULL,
    spread_notional numeric(38,18) NOT NULL,
    counterparty text NOT NULL,
    counterparty_id text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    accepted_at timestamp with time zone,
    fill_price numeric(38,18),
    fill_notional numeric(38,18),
    settled_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    rfq_id text,
    rfq_seq integer DEFAULT 1 NOT NULL,
    maker_id text,
    test boolean DEFAULT false NOT NULL,
    CONSTRAINT otc_desk_quotes_bound_ck CHECK ((((lifecycle = 'open'::trade.otc_quote_lifecycle) AND (accepted_at IS NULL) AND (fill_price IS NULL) AND (fill_notional IS NULL) AND (settled_at IS NULL)) OR ((lifecycle = 'expired'::trade.otc_quote_lifecycle) AND (accepted_at IS NULL) AND (fill_price IS NULL) AND (fill_notional IS NULL) AND (settled_at IS NULL)) OR ((lifecycle = 'bound'::trade.otc_quote_lifecycle) AND (accepted_at IS NOT NULL) AND (fill_price IS NOT NULL) AND (fill_notional IS NOT NULL) AND (settled_at IS NULL)) OR ((lifecycle = 'settled'::trade.otc_quote_lifecycle) AND (accepted_at IS NOT NULL) AND (fill_price IS NOT NULL) AND (fill_notional IS NOT NULL) AND (settled_at IS NOT NULL)))),
    CONSTRAINT otc_desk_quotes_counterparty_ck CHECK ((counterparty = ANY (ARRAY['platform'::text, 'maker'::text]))),
    CONSTRAINT otc_desk_quotes_prices_positive_ck CHECK (((mid_price > (0)::numeric) AND (quoted_price > (0)::numeric) AND (mid_notional > (0)::numeric) AND (user_notional > (0)::numeric))),
    CONSTRAINT otc_desk_quotes_qty_positive_ck CHECK ((qty > (0)::numeric)),
    CONSTRAINT otc_desk_quotes_rfq_seq_ck CHECK ((rfq_seq >= 1)),
    CONSTRAINT otc_desk_quotes_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT otc_desk_quotes_spread_bps_ck CHECK (((spread_bps >= 0) AND (spread_bps <= 5000)))
);

CREATE TABLE trade.own_funds_sweeps (
    key text NOT NULL,
    venue_id text NOT NULL,
    seq integer NOT NULL,
    prepared jsonb NOT NULL,
    signature jsonb NOT NULL,
    state text NOT NULL,
    reason text,
    tx_hash text,
    ledger_tx_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT own_funds_sweeps_key_ck CHECK ((key ~ '^own-funds-sweep:[a-z0-9][a-z0-9_-]*:[0-9]+$'::text)),
    CONSTRAINT own_funds_sweeps_posted_ck CHECK (((state <> 'posted'::text) OR ((tx_hash IS NOT NULL) AND (ledger_tx_id IS NOT NULL)))),
    CONSTRAINT own_funds_sweeps_seq_ck CHECK ((seq > 0)),
    CONSTRAINT own_funds_sweeps_state_ck CHECK ((state = ANY (ARRAY['sent'::text, 'held'::text, 'posted'::text, 'failed'::text]))),
    CONSTRAINT own_funds_sweeps_venue_ck CHECK ((length(btrim(venue_id)) > 0))
);

CREATE TABLE trade.paper_option_accounts (
    user_id uuid NOT NULL,
    asset text NOT NULL,
    start_balance numeric(38,18) NOT NULL,
    cash numeric(38,18) NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT paper_option_accounts_amounts_ck CHECK (((start_balance >= (0)::numeric) AND (cash >= (0)::numeric)))
);

CREATE TABLE trade.paper_option_orders (
    order_id uuid NOT NULL,
    user_id uuid NOT NULL,
    market_id uuid NOT NULL,
    side trade.order_side NOT NULL,
    price numeric(38,18) NOT NULL,
    qty numeric(38,18) NOT NULL,
    hold numeric(38,18) NOT NULL,
    wait_reason text,
    fill_price numeric(38,18),
    filled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT paper_option_orders_amounts_ck CHECK (((price > (0)::numeric) AND (qty > (0)::numeric) AND (hold >= (0)::numeric))),
    CONSTRAINT paper_option_orders_fill_ck CHECK (((fill_price IS NULL) = (filled_at IS NULL))),
    CONSTRAINT paper_option_orders_wait_ck CHECK (((wait_reason IS NULL) OR (wait_reason = ANY (ARRAY['no_quote'::text, 'not_marketable'::text]))))
);

CREATE TABLE trade.paper_option_positions (
    user_id uuid NOT NULL,
    market_id uuid NOT NULL,
    qty numeric(38,18) NOT NULL,
    cost numeric(38,18) NOT NULL,
    realized numeric(38,18) DEFAULT 0 NOT NULL,
    settle_mark numeric(38,18),
    settled_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT paper_option_positions_amounts_ck CHECK (((qty >= (0)::numeric) AND (cost >= (0)::numeric))),
    CONSTRAINT paper_option_positions_settle_ck CHECK (((settle_mark IS NULL) = (settled_at IS NULL)))
);

CREATE TABLE trade.position_close_batches (
    user_id text NOT NULL,
    client_batch_id text NOT NULL,
    market text,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.position_close_intents (
    user_id text NOT NULL,
    client_close_id text NOT NULL,
    position_id uuid NOT NULL,
    quantity numeric(38,18) NOT NULL,
    result jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.position_closed_at_backfill (
    position_id uuid NOT NULL,
    closed_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.position_funding_applied (
    position_id uuid NOT NULL,
    period_id text NOT NULL,
    paid numeric(38,18) NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.position_margin_adjustments (
    position_id uuid NOT NULL,
    client_adjustment_id text NOT NULL,
    request_fingerprint text NOT NULL,
    sequence integer NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    post_attempted_at timestamp with time zone,
    planned_delta numeric(38,18),
    CONSTRAINT position_margin_adjustments_check CHECK ((((status = 'pending'::text) AND (result IS NULL) AND (completed_at IS NULL)) OR ((status = 'completed'::text) AND (result IS NOT NULL) AND (completed_at IS NOT NULL)))),
    CONSTRAINT position_margin_adjustments_sequence_check CHECK ((sequence >= 2)),
    CONSTRAINT position_margin_adjustments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text])))
);

CREATE TABLE trade.position_margin_calls (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    position_id uuid NOT NULL,
    user_id uuid NOT NULL,
    market_id text NOT NULL,
    sequence integer NOT NULL,
    health_bps integer NOT NULL,
    called_at timestamp with time zone NOT NULL,
    delivered_at timestamp with time zone NOT NULL,
    cleared_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT position_margin_calls_health_ck CHECK ((health_bps >= 0)),
    CONSTRAINT position_margin_calls_seq_ck CHECK ((sequence >= 1))
);

CREATE TABLE trade.positions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id text NOT NULL,
    market_id uuid NOT NULL,
    side trade.position_side NOT NULL,
    status trade.position_status DEFAULT 'open'::trade.position_status NOT NULL,
    margin_mode trade.margin_mode DEFAULT 'isolated'::trade.margin_mode NOT NULL,
    size numeric(38,18) NOT NULL,
    entry_price numeric(38,18) NOT NULL,
    leverage numeric(8,2),
    margin_initial numeric(38,18) NOT NULL,
    margin_asset text NOT NULL,
    funding_paid numeric(38,18) DEFAULT 0 NOT NULL,
    liq_price numeric(38,18),
    opened_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    accepted_mark numeric(38,18),
    accepted_mark_at timestamp with time zone,
    closing_reason text,
    margin_current numeric(38,18) NOT NULL,
    margin_adjust_seq integer DEFAULT 1 NOT NULL,
    margin_adjust_request text,
    client_open_id text,
    CONSTRAINT ck_positions_isolated_margin_only CHECK ((margin_mode = 'isolated'::trade.margin_mode)),
    CONSTRAINT positions_accepted_mark_positive_ck CHECK (((accepted_mark IS NULL) OR (accepted_mark > (0)::numeric))),
    CONSTRAINT positions_closing_reason_ck CHECK ((((status <> 'closing'::trade.position_status) AND (closing_reason IS NULL)) OR ((status = 'closing'::trade.position_status) AND (closing_reason IS NOT NULL)))),
    CONSTRAINT positions_entry_positive_ck CHECK ((entry_price > (0)::numeric)),
    CONSTRAINT positions_leverage_positive_ck CHECK ((leverage > (0)::numeric)),
    CONSTRAINT positions_margin_adjust_seq_ck CHECK ((margin_adjust_seq >= 1)),
    CONSTRAINT positions_margin_current_ck CHECK ((margin_current >= (0)::numeric)),
    CONSTRAINT positions_margin_positive_ck CHECK ((margin_initial > (0)::numeric)),
    CONSTRAINT positions_size_positive_ck CHECK ((size > (0)::numeric))
);

CREATE TABLE trade.quant_live_halt_requests (
    id uuid NOT NULL,
    op text NOT NULL,
    halt_id uuid,
    user_id text,
    strategy_id text,
    reason text NOT NULL,
    status text NOT NULL,
    approval_id text NOT NULL,
    proposed_by text NOT NULL,
    approver_id text,
    confirmed_by text,
    applied_runs integer,
    applied_strategies integer,
    created_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT quant_live_halt_requests_decided_ck CHECK (((status = 'applied'::text) = (decided_at IS NOT NULL))),
    CONSTRAINT quant_live_halt_requests_op_ck CHECK ((op = ANY (ARRAY['halt_all'::text, 'restore'::text, 'restore_all'::text]))),
    CONSTRAINT quant_live_halt_requests_reason_ck CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500))),
    CONSTRAINT quant_live_halt_requests_status_ck CHECK ((status = ANY (ARRAY['awaiting_second'::text, 'applied'::text]))),
    CONSTRAINT quant_live_halt_requests_target_ck CHECK (((op = 'restore'::text) = (halt_id IS NOT NULL)))
);

CREATE TABLE trade.quant_live_halts (
    id uuid NOT NULL,
    user_id text NOT NULL,
    strategy_id text NOT NULL,
    scope text NOT NULL,
    reason text NOT NULL,
    halted_by text NOT NULL,
    halt_approver text,
    halt_request_id uuid,
    halted_at timestamp with time zone NOT NULL,
    restore_request_id uuid,
    restored_by text,
    restore_approver text,
    restored_at timestamp with time zone,
    CONSTRAINT quant_live_halts_all_ck CHECK (((scope = 'one'::text) OR ((halt_approver IS NOT NULL) AND (halt_request_id IS NOT NULL)))),
    CONSTRAINT quant_live_halts_restore_ck CHECK ((((restored_at IS NULL) AND (restored_by IS NULL) AND (restore_approver IS NULL) AND (restore_request_id IS NULL)) OR ((restored_at IS NOT NULL) AND (restored_by IS NOT NULL) AND (restore_approver IS NOT NULL) AND (restore_request_id IS NOT NULL)))),
    CONSTRAINT quant_live_halts_scope_ck CHECK ((scope = ANY (ARRAY['one'::text, 'all'::text]))),
    CONSTRAINT quant_live_halts_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.quant_live_run_events (
    user_id text NOT NULL,
    run_id uuid NOT NULL,
    n bigint NOT NULL,
    at timestamp with time zone NOT NULL,
    kind text NOT NULL,
    detail text NOT NULL
);

CREATE SEQUENCE trade.quant_live_run_events_n_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.quant_live_run_events_n_seq OWNED BY trade.quant_live_run_events.n;

CREATE TABLE trade.quant_live_run_orders (
    user_id text NOT NULL,
    run_id uuid NOT NULL,
    seq integer NOT NULL,
    action_key text NOT NULL,
    kind text NOT NULL,
    block integer,
    symbol text NOT NULL,
    side text NOT NULL,
    order_type text NOT NULL,
    size text NOT NULL,
    price text NOT NULL,
    reduce_only boolean NOT NULL,
    state text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT quant_live_run_orders_key_ck CHECK ((action_key ~ '^algo:(order|liquidate):'::text)),
    CONSTRAINT quant_live_run_orders_kind_ck CHECK ((kind = ANY (ARRAY['strategy'::text, 'manual'::text, 'liquidate'::text]))),
    CONSTRAINT quant_live_run_orders_price_ck CHECK ((price ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT quant_live_run_orders_seq_ck CHECK ((seq >= 1)),
    CONSTRAINT quant_live_run_orders_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT quant_live_run_orders_size_ck CHECK ((size ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT quant_live_run_orders_state_ck CHECK ((state = ANY (ARRAY['admitted'::text, 'accepted'::text, 'refused'::text, 'unknown'::text]))),
    CONSTRAINT quant_live_run_orders_type_ck CHECK ((order_type = ANY (ARRAY['market'::text, 'limit'::text])))
);

CREATE TABLE trade.quant_live_runs (
    user_id text NOT NULL,
    run_id uuid NOT NULL,
    strategy_id text NOT NULL,
    strategy_version integer NOT NULL,
    strategy_name text NOT NULL,
    venue_id text NOT NULL,
    region text NOT NULL,
    owner text NOT NULL,
    sub_account text NOT NULL,
    agent_address text NOT NULL,
    asset text NOT NULL,
    cap text NOT NULL,
    plan jsonb NOT NULL,
    restart_attempts integer NOT NULL,
    state_policy text NOT NULL,
    live_control boolean NOT NULL,
    state text NOT NULL,
    end_reason text,
    permission text NOT NULL,
    restarts integer DEFAULT 0 NOT NULL,
    next_seq integer DEFAULT 1 NOT NULL,
    strategy_state jsonb NOT NULL,
    heartbeat_at timestamp with time zone,
    stop_seq integer,
    created_at timestamp with time zone NOT NULL,
    started_at timestamp with time zone,
    stopped_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT quant_live_runs_agent_ck CHECK ((agent_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT quant_live_runs_attempts_ck CHECK (((restart_attempts >= 0) AND (restart_attempts <= 10))),
    CONSTRAINT quant_live_runs_cap_ck CHECK (((cap ~ '^[0-9]+(\.[0-9]+)?$'::text) AND (cap !~ '^0+(\.0+)?$'::text))),
    CONSTRAINT quant_live_runs_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT quant_live_runs_permission_ck CHECK ((permission = ANY (ARRAY['signing'::text, 'active'::text, 'revoked'::text]))),
    CONSTRAINT quant_live_runs_policy_ck CHECK ((state_policy = ANY (ARRAY['keep'::text, 'drop'::text]))),
    CONSTRAINT quant_live_runs_reason_ck CHECK (((end_reason IS NULL) OR (end_reason = ANY (ARRAY['user_stop'::text, 'liquidated'::text, 'attempts_exhausted'::text, 'account_frozen'::text])))),
    CONSTRAINT quant_live_runs_region_ck CHECK ((length(btrim(region)) > 0)),
    CONSTRAINT quant_live_runs_restarts_ck CHECK (((restarts >= 0) AND (restarts <= restart_attempts))),
    CONSTRAINT quant_live_runs_seq_ck CHECK ((next_seq >= 1)),
    CONSTRAINT quant_live_runs_state_ck CHECK ((state = ANY (ARRAY['signing'::text, 'running'::text, 'unknown'::text, 'stopped'::text, 'flat'::text, 'ended'::text, 'abandoned'::text]))),
    CONSTRAINT quant_live_runs_sub_ck CHECK ((sub_account ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT quant_live_runs_user_ck CHECK ((length(btrim(user_id)) > 0)),
    CONSTRAINT quant_live_runs_version_ck CHECK ((strategy_version > 0))
);

CREATE TABLE trade.recurring_buy_orders (
    order_key text NOT NULL,
    rule_id text NOT NULL,
    slot integer,
    kind text NOT NULL,
    symbol text NOT NULL,
    price numeric(38,18) NOT NULL,
    qty numeric(38,18) NOT NULL,
    status text NOT NULL,
    filled numeric(38,18) DEFAULT 0 NOT NULL,
    quote numeric(38,18) DEFAULT 0 NOT NULL,
    venue_fee numeric(38,18) DEFAULT 0 NOT NULL,
    builder_fee numeric(38,18) DEFAULT 0 NOT NULL,
    fee_asset text,
    placed_at timestamp with time zone NOT NULL,
    closed_at timestamp with time zone,
    CONSTRAINT recurring_buy_orders_key_ck CHECK ((order_key ~~ (('recurring:'::text || rule_id) || ':%'::text))),
    CONSTRAINT recurring_buy_orders_kind_ck CHECK ((kind = ANY (ARRAY['buy'::text, 'convert'::text]))),
    CONSTRAINT recurring_buy_orders_slot_ck CHECK (((kind = 'buy'::text) = (slot IS NOT NULL))),
    CONSTRAINT recurring_buy_orders_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'filled'::text, 'partial'::text, 'cancelled'::text, 'refused'::text, 'skipped_price_range'::text])))
);

CREATE TABLE trade.recurring_buy_rules (
    rule_id text NOT NULL,
    user_id text NOT NULL,
    client_request_id text NOT NULL,
    request_hash text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    agent_address text NOT NULL,
    region text NOT NULL,
    quote_asset text NOT NULL,
    basket jsonb NOT NULL,
    amount numeric(38,18) NOT NULL,
    frequency text NOT NULL,
    max_investment numeric(38,18),
    status text NOT NULL,
    status_reason text,
    next_run_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT recurring_buy_rules_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT recurring_buy_rules_frequency_ck CHECK ((frequency = ANY (ARRAY['hourly'::text, 'daily'::text, 'weekly'::text]))),
    CONSTRAINT recurring_buy_rules_max_ck CHECK (((max_investment IS NULL) OR (max_investment > (0)::numeric))),
    CONSTRAINT recurring_buy_rules_status_ck CHECK ((status = ANY (ARRAY['signing'::text, 'active'::text, 'suspended_insufficient_funds'::text, 'paused'::text, 'completed'::text, 'terminated'::text])))
);

CREATE TABLE trade.recurring_buy_slots (
    rule_id text NOT NULL,
    slot integer NOT NULL,
    amount numeric(38,18) NOT NULL,
    outcome text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT recurring_buy_slots_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT recurring_buy_slots_outcome_ck CHECK ((outcome = ANY (ARRAY['pending'::text, 'bought'::text, 'skipped_insufficient_funds'::text, 'skipped_not_permitted'::text])))
);

CREATE TABLE trade.recurring_buy_topups (
    rule_id text NOT NULL,
    client_id text NOT NULL,
    amount numeric(38,18) NOT NULL,
    max_before numeric(38,18) NOT NULL,
    max_after numeric(38,18) NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT recurring_buy_topups_after_ck CHECK ((max_after = (max_before + amount))),
    CONSTRAINT recurring_buy_topups_amount_ck CHECK ((amount > (0)::numeric))
);

CREATE TABLE trade.risk_agreement_acceptances (
    user_id uuid NOT NULL,
    kind text NOT NULL,
    version bigint NOT NULL,
    region text NOT NULL,
    text_id text NOT NULL,
    accepted_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.risk_agreement_texts (
    kind text NOT NULL,
    version bigint NOT NULL,
    region text NOT NULL,
    text_id text NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    body_sha256 text NOT NULL,
    CONSTRAINT risk_agreement_texts_body_check CHECK ((length(btrim(body)) > 0)),
    CONSTRAINT risk_agreement_texts_region_check CHECK (((region = upper(btrim(region))) AND ((length(region) >= 1) AND (length(region) <= 16)))),
    CONSTRAINT risk_agreement_texts_title_check CHECK ((length(btrim(title)) > 0))
);

CREATE TABLE trade.risk_agreement_versions (
    kind text NOT NULL,
    version bigint NOT NULL,
    operator_id text NOT NULL,
    approver_id text NOT NULL,
    approval_id text NOT NULL,
    reason text NOT NULL,
    published_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
    CONSTRAINT risk_agreement_versions_kind_check CHECK ((kind = ANY (ARRAY['derivatives_risk'::text, 'margin_terms'::text]))),
    CONSTRAINT risk_agreement_versions_version_check CHECK ((version >= 1))
);

CREATE TABLE trade.scale_groups (
    id text NOT NULL,
    user_id text NOT NULL,
    client_group_id text NOT NULL,
    market_id uuid NOT NULL,
    side trade.order_side NOT NULL,
    params jsonb NOT NULL,
    child_order_ids jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE trade.server_venue_agent_keys (
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    kind text NOT NULL,
    generation integer NOT NULL,
    agent_address text NOT NULL,
    valid_until timestamp with time zone NOT NULL,
    status text NOT NULL,
    stopped_reason text,
    stopped_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT server_venue_agent_keys_agent_ck CHECK ((agent_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT server_venue_agent_keys_gen_ck CHECK ((generation >= 0)),
    CONSTRAINT server_venue_agent_keys_kind_ck CHECK ((kind = ANY (ARRAY['recurring-buys'::text, 'grid-bots'::text, 'auto-top-up'::text, 'protections'::text, 'spot-orders'::text]))),
    CONSTRAINT server_venue_agent_keys_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT server_venue_agent_keys_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'pending_renewal'::text, 'stopped'::text]))),
    CONSTRAINT server_venue_agent_keys_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.signal_alert_results (
    webhook_id uuid NOT NULL,
    alert_id text NOT NULL,
    status integer NOT NULL,
    body jsonb NOT NULL,
    created_at timestamp with time zone NOT NULL
);

CREATE TABLE trade.signal_intents (
    id uuid NOT NULL,
    webhook_id uuid NOT NULL,
    alert_id text NOT NULL,
    action text NOT NULL,
    intent_key text NOT NULL,
    side text NOT NULL,
    sizing jsonb NOT NULL,
    status text NOT NULL,
    action_key text,
    venue_client_order_id text,
    code text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT signal_intents_action_ck CHECK ((action = ANY (ARRAY['open'::text, 'close'::text]))),
    CONSTRAINT signal_intents_alert_ck CHECK (((length(alert_id) >= 1) AND (length(alert_id) <= 120))),
    CONSTRAINT signal_intents_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT signal_intents_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'prepared'::text, 'refused'::text, 'unknown'::text])))
);

CREATE TABLE trade.signal_webhooks (
    id uuid NOT NULL,
    user_id text NOT NULL,
    client_request_id text NOT NULL,
    symbol text NOT NULL,
    venue_owner text NOT NULL,
    region text NOT NULL,
    token_hash text NOT NULL,
    token_prefix text NOT NULL,
    place_grant jsonb NOT NULL,
    grant_expires_at timestamp with time zone NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT signal_webhooks_hash_ck CHECK ((token_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT signal_webhooks_owner_ck CHECK ((venue_owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT signal_webhooks_prefix_ck CHECK ((length(token_prefix) = 6)),
    CONSTRAINT signal_webhooks_state_ck CHECK ((state = ANY (ARRAY['active'::text, 'paused'::text, 'ended'::text]))),
    CONSTRAINT signal_webhooks_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.spot_candles (
    market_id uuid NOT NULL,
    timeframe text NOT NULL,
    open_time_ms bigint NOT NULL,
    open text NOT NULL,
    high text NOT NULL,
    low text NOT NULL,
    close text NOT NULL,
    volume text NOT NULL
);

COMMENT ON TABLE trade.spot_candles IS 'Materialized OHLCV from non-seeded taker fills; job default OFF; no invented zeros';

CREATE TABLE trade.statement_exports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    request_key text NOT NULL,
    range_from timestamp with time zone NOT NULL,
    range_to timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    file text,
    sha256 text,
    order_rows integer,
    trade_rows integer,
    ledger_rows integer,
    error_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT statement_exports_key_ck CHECK (((char_length(request_key) >= 8) AND (char_length(request_key) <= 128))),
    CONSTRAINT statement_exports_range_ck CHECK ((range_to > range_from)),
    CONSTRAINT statement_exports_state_ck CHECK ((((status = 'pending'::text) AND (file IS NULL) AND (sha256 IS NULL) AND (error_code IS NULL) AND (finished_at IS NULL)) OR ((status = 'finished'::text) AND (file IS NOT NULL) AND (sha256 ~ '^[0-9a-f]{64}$'::text) AND (error_code IS NULL) AND (order_rows >= 0) AND (trade_rows >= 0) AND (ledger_rows >= 0) AND (finished_at IS NOT NULL)) OR ((status = 'failed'::text) AND (file IS NULL) AND (error_code IS NOT NULL) AND (finished_at IS NOT NULL))))
);

CREATE TABLE trade.tier_passes (
    id uuid NOT NULL,
    pass_key text NOT NULL,
    user_id uuid NOT NULL,
    campaign_id text NOT NULL,
    tier_id text NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    schedule_version text NOT NULL,
    granted_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    ended_at timestamp with time zone,
    end_reason text,
    replaced_by text,
    CONSTRAINT tier_passes_campaign_ck CHECK ((length(btrim(campaign_id)) > 0)),
    CONSTRAINT tier_passes_end_ck CHECK ((((ended_at IS NULL) AND (end_reason IS NULL) AND (replaced_by IS NULL)) OR ((end_reason = 'expired'::text) AND (ended_at = ends_at) AND (replaced_by IS NULL)) OR ((end_reason = 'replaced'::text) AND (ended_at IS NOT NULL) AND (ended_at < ends_at) AND (replaced_by IS NOT NULL)))),
    CONSTRAINT tier_passes_end_reason_ck CHECK ((end_reason = ANY (ARRAY['expired'::text, 'replaced'::text]))),
    CONSTRAINT tier_passes_granted_by_ck CHECK ((length(btrim(granted_by)) > 0)),
    CONSTRAINT tier_passes_key_ck CHECK ((pass_key = ((('trial-pass:'::text || campaign_id) || ':'::text) || (user_id)::text))),
    CONSTRAINT tier_passes_span_ck CHECK ((ends_at > starts_at)),
    CONSTRAINT tier_passes_tier_ck CHECK (((length(btrim(tier_id)) > 0) AND (tier_id <> 'regular'::text)))
);

CREATE TABLE trade.user_venue_actions (
    user_id text NOT NULL,
    business_key text NOT NULL,
    venue_id text NOT NULL,
    kind text NOT NULL,
    prepared jsonb NOT NULL,
    digest text NOT NULL,
    signature jsonb,
    last_outcome jsonb,
    created_at timestamp with time zone NOT NULL,
    signed_at timestamp with time zone,
    submitted_at timestamp with time zone,
    sending_until timestamp with time zone,
    builder_fee_bases jsonb,
    CONSTRAINT user_venue_actions_key_ck CHECK (((length(business_key) >= 3) AND (length(business_key) <= 200))),
    CONSTRAINT user_venue_actions_signed_ck CHECK (((signature IS NULL) = (signed_at IS NULL))),
    CONSTRAINT user_venue_actions_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_agent_accounts (
    user_id text NOT NULL,
    account_id uuid NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text,
    name text NOT NULL,
    asset text NOT NULL,
    cap text NOT NULL,
    agent_address text NOT NULL,
    fund_amount text NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    opened_at timestamp with time zone,
    closed_at timestamp with time zone,
    max_order_notional text,
    max_leverage integer,
    max_daily_loss text,
    CONSTRAINT user_venue_agent_accounts_agent_ck CHECK ((agent_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_agent_accounts_cap_ck CHECK ((cap ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT user_venue_agent_accounts_closed_ck CHECK (((status = 'closed'::text) = (closed_at IS NOT NULL))),
    CONSTRAINT user_venue_agent_accounts_fund_ck CHECK ((fund_amount ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT user_venue_agent_accounts_max_daily_loss_ck CHECK (((max_daily_loss ~ '^[0-9]+(\.[0-9]+)?$'::text) AND (max_daily_loss !~ '^0+(\.0+)?$'::text))),
    CONSTRAINT user_venue_agent_accounts_max_leverage_ck CHECK ((max_leverage >= 1)),
    CONSTRAINT user_venue_agent_accounts_max_order_ck CHECK (((max_order_notional ~ '^[0-9]+(\.[0-9]+)?$'::text) AND (max_order_notional !~ '^0+(\.0+)?$'::text))),
    CONSTRAINT user_venue_agent_accounts_name_ck CHECK (((length(btrim(name)) >= 1) AND (length(btrim(name)) <= 64))),
    CONSTRAINT user_venue_agent_accounts_open_ck CHECK (((status <> ALL (ARRAY['open'::text, 'closed'::text])) OR ((sub_account IS NOT NULL) AND (opened_at IS NOT NULL)))),
    CONSTRAINT user_venue_agent_accounts_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_agent_accounts_status_ck CHECK ((status = ANY (ARRAY['opening'::text, 'open'::text, 'closed'::text, 'abandoned'::text]))),
    CONSTRAINT user_venue_agent_accounts_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_agent_connections (
    key_id uuid NOT NULL,
    user_id text NOT NULL,
    account_id uuid NOT NULL,
    created_at timestamp with time zone NOT NULL,
    ended_at timestamp with time zone,
    CONSTRAINT user_venue_agent_connections_order_ck CHECK (((ended_at IS NULL) OR (ended_at >= created_at))),
    CONSTRAINT user_venue_agent_connections_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_agent_desk_audit (
    id uuid NOT NULL,
    action text NOT NULL,
    key_id uuid NOT NULL,
    user_id text NOT NULL,
    account_id uuid NOT NULL,
    operator_id text NOT NULL,
    reason text NOT NULL,
    request_id text NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_agent_desk_audit_action_ck CHECK ((action = 'quarantine'::text)),
    CONSTRAINT user_venue_agent_desk_audit_operator_ck CHECK ((length(btrim(operator_id)) > 0)),
    CONSTRAINT user_venue_agent_desk_audit_reason_ck CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500))),
    CONSTRAINT user_venue_agent_desk_audit_request_ck CHECK (((length(btrim(request_id)) >= 1) AND (length(btrim(request_id)) <= 200))),
    CONSTRAINT user_venue_agent_desk_audit_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_agent_moves (
    user_id text NOT NULL,
    account_id uuid NOT NULL,
    move_id uuid NOT NULL,
    direction text NOT NULL,
    amount text NOT NULL,
    state text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_agent_moves_amount_ck CHECK (((amount ~ '^[0-9]+(\.[0-9]+)?$'::text) AND (amount !~ '^0+(\.0+)?$'::text))),
    CONSTRAINT user_venue_agent_moves_direction_ck CHECK ((direction = ANY (ARRAY['into_sub_account'::text, 'out_of_sub_account'::text]))),
    CONSTRAINT user_venue_agent_moves_state_ck CHECK ((state = ANY (ARRAY['pending'::text, 'done'::text, 'refused'::text])))
);

CREATE TABLE trade.user_venue_agent_order_calls (
    request_id text NOT NULL,
    key_id uuid NOT NULL,
    user_id text NOT NULL,
    client_order_id text,
    venue_order_id text,
    code text,
    called_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_agent_order_calls_request_ck CHECK (((length(btrim(request_id)) >= 1) AND (length(btrim(request_id)) <= 128))),
    CONSTRAINT user_venue_agent_order_calls_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_algo_orders (
    id uuid NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    client_key text NOT NULL,
    kind text NOT NULL,
    symbol text NOT NULL,
    side text NOT NULL,
    total_qty numeric(78,18) NOT NULL,
    duration_ms bigint NOT NULL,
    slice_interval_ms bigint NOT NULL,
    lot_size numeric(78,18) NOT NULL,
    plan jsonb NOT NULL,
    next_slice integer DEFAULT 0 NOT NULL,
    limit_price numeric(78,18),
    trigger_price numeric(78,18),
    trigger_above boolean,
    triggered_at timestamp with time zone,
    agent_address text NOT NULL,
    region text NOT NULL,
    status text NOT NULL,
    failure text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_algo_orders_duration_ck CHECK ((duration_ms > 0)),
    CONSTRAINT user_venue_algo_orders_interval_ck CHECK ((slice_interval_ms > 0)),
    CONSTRAINT user_venue_algo_orders_kind_ck CHECK ((kind = 'twap'::text)),
    CONSTRAINT user_venue_algo_orders_next_ck CHECK ((next_slice >= 0)),
    CONSTRAINT user_venue_algo_orders_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_algo_orders_qty_ck CHECK ((total_qty > (0)::numeric)),
    CONSTRAINT user_venue_algo_orders_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT user_venue_algo_orders_status_ck CHECK ((status = ANY (ARRAY['active'::text, 'sending'::text, 'cancelling'::text, 'cancelled'::text, 'completed'::text, 'failed'::text]))),
    CONSTRAINT user_venue_algo_orders_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_auto_top_up_adds (
    setting_id uuid NOT NULL,
    sequence integer NOT NULL,
    run integer NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    symbol text NOT NULL,
    agent_address text NOT NULL,
    amount numeric(78,18) NOT NULL,
    change_key text NOT NULL,
    margin_at numeric(78,18) NOT NULL,
    state text NOT NULL,
    refusal text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_auto_top_up_adds_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT user_venue_auto_top_up_adds_seq_ck CHECK ((sequence >= 1)),
    CONSTRAINT user_venue_auto_top_up_adds_state_ck CHECK ((state = ANY (ARRAY['sending'::text, 'added'::text, 'refused'::text])))
);

CREATE TABLE trade.user_venue_auto_top_up_permissions (
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    agent_address text NOT NULL,
    asset text NOT NULL,
    cap numeric(78,18) NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_auto_top_up_permissions_agent_ck CHECK ((agent_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_auto_top_up_permissions_cap_ck CHECK ((cap > (0)::numeric)),
    CONSTRAINT user_venue_auto_top_up_permissions_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_auto_top_up_permissions_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_auto_top_ups (
    id uuid NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    symbol text NOT NULL,
    trigger_level numeric(78,18) NOT NULL,
    amount_each numeric(78,18) NOT NULL,
    cap numeric(78,18) NOT NULL,
    enabled boolean NOT NULL,
    run integer NOT NULL,
    armed boolean NOT NULL,
    stopped text,
    next_sequence integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_auto_top_ups_amount_ck CHECK ((amount_each > (0)::numeric)),
    CONSTRAINT user_venue_auto_top_ups_cap_ck CHECK ((cap >= amount_each)),
    CONSTRAINT user_venue_auto_top_ups_level_ck CHECK ((trigger_level > (0)::numeric)),
    CONSTRAINT user_venue_auto_top_ups_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_auto_top_ups_run_ck CHECK ((run >= 1)),
    CONSTRAINT user_venue_auto_top_ups_seq_ck CHECK ((next_sequence >= 1)),
    CONSTRAINT user_venue_auto_top_ups_stopped_ck CHECK (((stopped IS NULL) OR (stopped = ANY (ARRAY['cap'::text, 'permission_cap'::text])))),
    CONSTRAINT user_venue_auto_top_ups_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_balance_watch_accounts (
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text NOT NULL,
    fills_since timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_balance_watch_accounts_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE trade.user_venue_balance_watch_seen (
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text NOT NULL,
    record_id text NOT NULL
);

CREATE TABLE trade.user_venue_balance_watch_totals (
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text NOT NULL,
    asset text NOT NULL,
    total numeric(78,18) NOT NULL,
    unreported integer DEFAULT 0 NOT NULL,
    CONSTRAINT user_venue_balance_watch_totals_total_ck CHECK ((total >= (0)::numeric)),
    CONSTRAINT user_venue_balance_watch_totals_unreported_ck CHECK ((unreported >= 0))
);

CREATE TABLE trade.user_venue_cool_down_warnings (
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    venue_client_order_id text NOT NULL,
    minutes integer NOT NULL,
    loss_fill_id text NOT NULL,
    loss_at timestamp with time zone NOT NULL,
    warned_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_cool_down_warnings_cloid_ck CHECK ((venue_client_order_id ~ '^0x[0-9a-f]{32}$'::text)),
    CONSTRAINT user_venue_cool_down_warnings_loss_ck CHECK ((length(btrim(loss_fill_id)) > 0)),
    CONSTRAINT user_venue_cool_down_warnings_minutes_ck CHECK (((minutes >= 1) AND (minutes <= 1440))),
    CONSTRAINT user_venue_cool_down_warnings_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_cool_down_warnings_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_cool_downs (
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    mode text,
    minutes integer,
    pending boolean DEFAULT false NOT NULL,
    pending_mode text,
    pending_minutes integer,
    pending_effective_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_cool_downs_minutes_ck CHECK (((minutes IS NULL) OR ((minutes >= 1) AND (minutes <= 1440)))),
    CONSTRAINT user_venue_cool_downs_mode_ck CHECK (((mode IS NULL) OR (mode = ANY (ARRAY['advisory'::text, 'blocking'::text])))),
    CONSTRAINT user_venue_cool_downs_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_cool_downs_pending_ck CHECK (((pending AND (pending_effective_at IS NOT NULL)) OR ((NOT pending) AND (pending_mode IS NULL) AND (pending_effective_at IS NULL)))),
    CONSTRAINT user_venue_cool_downs_pending_minutes_ck CHECK (((pending_minutes IS NULL) OR ((pending_minutes >= 1) AND (pending_minutes <= 1440)))),
    CONSTRAINT user_venue_cool_downs_pending_mode_ck CHECK (((pending_mode IS NULL) OR (pending_mode = ANY (ARRAY['advisory'::text, 'blocking'::text])))),
    CONSTRAINT user_venue_cool_downs_pending_terms_ck CHECK (((pending_mode IS NULL) = (pending_minutes IS NULL))),
    CONSTRAINT user_venue_cool_downs_terms_ck CHECK (((mode IS NULL) = (minutes IS NULL))),
    CONSTRAINT user_venue_cool_downs_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_daily_loss_limits (
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    asset text NOT NULL,
    mode text,
    limit_amount numeric(78,18),
    pending boolean DEFAULT false NOT NULL,
    pending_mode text,
    pending_limit numeric(78,18),
    pending_effective_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_daily_loss_limits_asset_ck CHECK ((length(btrim(asset)) > 0)),
    CONSTRAINT user_venue_daily_loss_limits_limit_ck CHECK (((limit_amount IS NULL) OR (limit_amount > (0)::numeric))),
    CONSTRAINT user_venue_daily_loss_limits_mode_ck CHECK (((mode IS NULL) OR (mode = ANY (ARRAY['advisory'::text, 'blocking'::text])))),
    CONSTRAINT user_venue_daily_loss_limits_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_daily_loss_limits_pending_ck CHECK (((pending AND (pending_effective_at IS NOT NULL)) OR ((NOT pending) AND (pending_mode IS NULL) AND (pending_effective_at IS NULL)))),
    CONSTRAINT user_venue_daily_loss_limits_pending_limit_ck CHECK (((pending_limit IS NULL) OR (pending_limit > (0)::numeric))),
    CONSTRAINT user_venue_daily_loss_limits_pending_mode_ck CHECK (((pending_mode IS NULL) OR (pending_mode = ANY (ARRAY['advisory'::text, 'blocking'::text])))),
    CONSTRAINT user_venue_daily_loss_limits_pending_terms_ck CHECK (((pending_mode IS NULL) = (pending_limit IS NULL))),
    CONSTRAINT user_venue_daily_loss_limits_terms_ck CHECK (((mode IS NULL) = (limit_amount IS NULL))),
    CONSTRAINT user_venue_daily_loss_limits_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_daily_loss_warnings (
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    venue_client_order_id text NOT NULL,
    asset text NOT NULL,
    limit_amount numeric(78,18) NOT NULL,
    loss_amount numeric(78,18) NOT NULL,
    warned_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_daily_loss_warnings_asset_ck CHECK ((length(btrim(asset)) > 0)),
    CONSTRAINT user_venue_daily_loss_warnings_cloid_ck CHECK ((venue_client_order_id ~ '^0x[0-9a-f]{32}$'::text)),
    CONSTRAINT user_venue_daily_loss_warnings_limit_ck CHECK ((limit_amount > (0)::numeric)),
    CONSTRAINT user_venue_daily_loss_warnings_loss_ck CHECK ((loss_amount >= (0)::numeric)),
    CONSTRAINT user_venue_daily_loss_warnings_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_daily_loss_warnings_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_engine_protections (
    id uuid NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    client_key text NOT NULL,
    symbol text NOT NULL,
    kind text NOT NULL,
    side text NOT NULL,
    quantity numeric(78,18) NOT NULL,
    trigger_source text NOT NULL,
    trigger_price numeric(78,18),
    trailing_distance numeric(78,18),
    best_price numeric(78,18),
    agent_address text NOT NULL,
    region text NOT NULL,
    status text NOT NULL,
    failure text,
    cancel_reason text,
    fired_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_engine_protections_fields_ck CHECK ((((kind = 'stop_market'::text) AND (trigger_price IS NOT NULL) AND (trailing_distance IS NULL)) OR ((kind = 'trailing_stop'::text) AND (trigger_price IS NULL) AND (trailing_distance IS NOT NULL) AND (best_price IS NOT NULL)))),
    CONSTRAINT user_venue_engine_protections_kind_ck CHECK ((kind = ANY (ARRAY['stop_market'::text, 'trailing_stop'::text]))),
    CONSTRAINT user_venue_engine_protections_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_engine_protections_qty_ck CHECK ((quantity > (0)::numeric)),
    CONSTRAINT user_venue_engine_protections_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT user_venue_engine_protections_source_ck CHECK ((trigger_source = ANY (ARRAY['mark'::text, 'index'::text]))),
    CONSTRAINT user_venue_engine_protections_status_ck CHECK ((status = ANY (ARRAY['armed'::text, 'firing'::text, 'fired'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT user_venue_engine_protections_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_entry_exits (
    id uuid NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    client_key text NOT NULL,
    entry_key text NOT NULL,
    symbol text NOT NULL,
    kind text NOT NULL,
    side text NOT NULL,
    trigger_price numeric(78,18) NOT NULL,
    trigger_source text NOT NULL,
    region text NOT NULL,
    status text NOT NULL,
    unprotected numeric(78,18) DEFAULT 0 NOT NULL,
    failure text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_entry_exits_kind_ck CHECK ((kind = ANY (ARRAY['take_profit'::text, 'stop_loss'::text]))),
    CONSTRAINT user_venue_entry_exits_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_entry_exits_price_ck CHECK ((trigger_price > (0)::numeric)),
    CONSTRAINT user_venue_entry_exits_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT user_venue_entry_exits_source_ck CHECK ((trigger_source = ANY (ARRAY['mark'::text, 'last'::text]))),
    CONSTRAINT user_venue_entry_exits_status_ck CHECK ((status = ANY (ARRAY['waiting'::text, 'set'::text, 'failed'::text, 'cancelled'::text]))),
    CONSTRAINT user_venue_entry_exits_unprotected_ck CHECK ((unprotected >= (0)::numeric)),
    CONSTRAINT user_venue_entry_exits_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_journal_replays (
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text DEFAULT ''::text NOT NULL,
    trade_id text NOT NULL,
    complete boolean NOT NULL,
    bar_interval text NOT NULL,
    bars jsonb NOT NULL,
    stops jsonb NOT NULL,
    stored_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_journal_replays_bars_ck CHECK ((jsonb_typeof(bars) = 'array'::text)),
    CONSTRAINT user_venue_journal_replays_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_journal_replays_stops_ck CHECK ((jsonb_typeof(stops) = 'array'::text)),
    CONSTRAINT user_venue_journal_replays_trade_ck CHECK ((length(btrim(trade_id)) > 0)),
    CONSTRAINT user_venue_journal_replays_venue_ck CHECK ((length(btrim(venue_id)) > 0))
);

CREATE TABLE trade.user_venue_journal_trades (
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text DEFAULT ''::text NOT NULL,
    trade_id text NOT NULL,
    symbol text NOT NULL,
    closed_at timestamp with time zone NOT NULL,
    complete boolean NOT NULL,
    trade jsonb NOT NULL,
    stored_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_journal_trades_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_journal_trades_trade_ck CHECK ((length(btrim(trade_id)) > 0)),
    CONSTRAINT user_venue_journal_trades_trade_json_ck CHECK ((jsonb_typeof(trade) = 'object'::text)),
    CONSTRAINT user_venue_journal_trades_venue_ck CHECK ((length(btrim(venue_id)) > 0))
);

CREATE TABLE trade.user_venue_margin_use_marks (
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text NOT NULL,
    level numeric(78,18) NOT NULL,
    crossing integer NOT NULL,
    armed boolean NOT NULL,
    margin_use numeric(78,18) NOT NULL,
    read_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_margin_use_marks_crossing_ck CHECK ((crossing >= 0)),
    CONSTRAINT user_venue_margin_use_marks_level_ck CHECK ((level > (0)::numeric)),
    CONSTRAINT user_venue_margin_use_marks_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_margin_use_marks_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_own_agent_allowances (
    user_id text NOT NULL,
    allowance_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text NOT NULL,
    asset text NOT NULL,
    amount text NOT NULL,
    period text NOT NULL,
    agent_address text NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    active_at timestamp with time zone,
    revoked_at timestamp with time zone,
    CONSTRAINT user_venue_own_agent_allowances_active_ck CHECK (((status <> ALL (ARRAY['active'::text, 'revoked'::text])) OR (active_at IS NOT NULL))),
    CONSTRAINT user_venue_own_agent_allowances_agent_ck CHECK ((agent_address ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_own_agent_allowances_amount_ck CHECK (((amount ~ '^[0-9]+(\.[0-9]+)?$'::text) AND (amount !~ '^0+(\.0+)?$'::text))),
    CONSTRAINT user_venue_own_agent_allowances_ends_ck CHECK ((ends_at > created_at)),
    CONSTRAINT user_venue_own_agent_allowances_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_own_agent_allowances_period_ck CHECK ((period = ANY (ARRAY['day'::text, 'week'::text, 'month'::text]))),
    CONSTRAINT user_venue_own_agent_allowances_revoked_ck CHECK (((status = 'revoked'::text) = (revoked_at IS NOT NULL))),
    CONSTRAINT user_venue_own_agent_allowances_status_ck CHECK ((status = ANY (ARRAY['signing'::text, 'active'::text, 'revoked'::text, 'abandoned'::text]))),
    CONSTRAINT user_venue_own_agent_allowances_sub_ck CHECK ((sub_account ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_own_agent_allowances_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_own_agent_draws (
    user_id text NOT NULL,
    allowance_id uuid NOT NULL,
    order_id uuid NOT NULL,
    symbol text NOT NULL,
    side text NOT NULL,
    order_type text NOT NULL,
    size text NOT NULL,
    price text NOT NULL,
    amount text NOT NULL,
    state text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_own_agent_draws_amount_ck CHECK ((amount ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT user_venue_own_agent_draws_price_ck CHECK ((price ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT user_venue_own_agent_draws_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT user_venue_own_agent_draws_size_ck CHECK ((size ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT user_venue_own_agent_draws_state_ck CHECK ((state = ANY (ARRAY['admitted'::text, 'refused'::text]))),
    CONSTRAINT user_venue_own_agent_draws_type_ck CHECK ((order_type = ANY (ARRAY['market'::text, 'limit'::text])))
);

CREATE TABLE trade.user_venue_own_agent_events (
    user_id text NOT NULL,
    agent_id uuid NOT NULL,
    event_key text NOT NULL,
    kind text NOT NULL,
    detail jsonb NOT NULL,
    at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_own_agent_events_kind_ck CHECK ((kind = ANY (ARRAY['refused'::text, 'stop_set'::text, 'started'::text, 'stopped'::text])))
);

CREATE TABLE trade.user_venue_own_agent_plans (
    user_id text NOT NULL,
    agent_id uuid NOT NULL,
    plan_id uuid NOT NULL,
    rules jsonb NOT NULL,
    region text NOT NULL,
    status text NOT NULL,
    state jsonb NOT NULL,
    rev integer DEFAULT 0 NOT NULL,
    next_at timestamp with time zone,
    last_code text,
    created_at timestamp with time zone NOT NULL,
    started_at timestamp with time zone,
    stopped_at timestamp with time zone,
    CONSTRAINT user_venue_own_agent_plans_rules_ck CHECK (((rules ->> 'kind'::text) = ANY (ARRAY['grid'::text, 'dca'::text, 'rebalance'::text, 'stop'::text]))),
    CONSTRAINT user_venue_own_agent_plans_running_ck CHECK (((status = 'running'::text) = (next_at IS NOT NULL))),
    CONSTRAINT user_venue_own_agent_plans_status_ck CHECK ((status = ANY (ARRAY['ready'::text, 'running'::text, 'stopped'::text]))),
    CONSTRAINT user_venue_own_agent_plans_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_own_agent_rebalances (
    user_id text NOT NULL,
    proposal_id uuid NOT NULL,
    agent_id uuid NOT NULL,
    allowance_id uuid NOT NULL,
    sub_account text NOT NULL,
    asset text NOT NULL,
    targets jsonb NOT NULL,
    holdings jsonb NOT NULL,
    total_value text NOT NULL,
    orders jsonb NOT NULL,
    status text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    decided_at timestamp with time zone,
    CONSTRAINT user_venue_own_agent_rebalances_decided_ck CHECK (((status = 'proposed'::text) = (decided_at IS NULL))),
    CONSTRAINT user_venue_own_agent_rebalances_orders_ck CHECK (((jsonb_typeof(orders) = 'array'::text) AND (jsonb_array_length(orders) > 0))),
    CONSTRAINT user_venue_own_agent_rebalances_status_ck CHECK ((status = ANY (ARRAY['proposed'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT user_venue_own_agent_rebalances_sub_ck CHECK ((sub_account ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_own_agent_rebalances_total_ck CHECK ((total_value ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT user_venue_own_agent_rebalances_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_profit_lock_offers (
    offer_key text NOT NULL,
    lock_id uuid NOT NULL,
    user_id text NOT NULL,
    week_from timestamp with time zone NOT NULL,
    asset text NOT NULL,
    profit numeric(78,18) NOT NULL,
    target numeric(78,18) NOT NULL,
    share_percent numeric(78,18) NOT NULL,
    amount numeric(78,18) NOT NULL,
    cold_wallet text NOT NULL,
    withdrawal_key text NOT NULL,
    state text NOT NULL,
    created_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    declined_at timestamp with time zone,
    CONSTRAINT user_venue_profit_lock_offers_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT user_venue_profit_lock_offers_state_ck CHECK ((state = ANY (ARRAY['ready'::text, 'declined'::text])))
);

CREATE TABLE trade.user_venue_profit_locks (
    id uuid NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    asset text NOT NULL,
    target numeric(78,18) NOT NULL,
    share_percent numeric(78,18) NOT NULL,
    cold_wallet text NOT NULL,
    week_from timestamp with time zone NOT NULL,
    test_aged_at timestamp with time zone,
    last_read_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_profit_locks_asset_ck CHECK ((length(btrim(asset)) > 0)),
    CONSTRAINT user_venue_profit_locks_cold_ck CHECK ((cold_wallet ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_profit_locks_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_profit_locks_share_ck CHECK (((share_percent > (0)::numeric) AND (share_percent <= (100)::numeric))),
    CONSTRAINT user_venue_profit_locks_target_ck CHECK ((target > (0)::numeric)),
    CONSTRAINT user_venue_profit_locks_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_risk_alert_settings (
    id uuid NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    symbol text NOT NULL,
    enabled boolean NOT NULL,
    margin_level numeric(78,18),
    ratio_level numeric(78,18),
    armed_margin boolean NOT NULL,
    armed_margin_call boolean NOT NULL,
    armed_liquidation boolean NOT NULL,
    next_sequence integer NOT NULL,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_risk_alert_settings_margin_ck CHECK (((margin_level IS NULL) OR (margin_level > (0)::numeric))),
    CONSTRAINT user_venue_risk_alert_settings_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_risk_alert_settings_ratio_ck CHECK (((ratio_level IS NULL) OR ((ratio_level > (0)::numeric) AND (ratio_level < (100)::numeric)))),
    CONSTRAINT user_venue_risk_alert_settings_seq_ck CHECK ((next_sequence >= 1)),
    CONSTRAINT user_venue_risk_alert_settings_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_risk_alerts (
    setting_id uuid NOT NULL,
    sequence integer NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    symbol text NOT NULL,
    kind text NOT NULL,
    alert_key text NOT NULL,
    asset text NOT NULL,
    level numeric(78,18) NOT NULL,
    margin_with_result numeric(78,18) NOT NULL,
    maintenance numeric(78,18),
    margin_ratio numeric(78,18),
    asked numeric(78,18),
    created_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT user_venue_risk_alerts_asked_ck CHECK (((asked IS NULL) OR (asked >= (0)::numeric))),
    CONSTRAINT user_venue_risk_alerts_kind_ck CHECK ((kind = ANY (ARRAY['margin'::text, 'margin_call'::text, 'liquidation'::text]))),
    CONSTRAINT user_venue_risk_alerts_seq_ck CHECK ((sequence >= 1))
);

CREATE TABLE trade.user_venue_spot_conditionals (
    id uuid NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    client_key text NOT NULL,
    kind text NOT NULL,
    symbol text NOT NULL,
    side text NOT NULL,
    quantity numeric(78,18) NOT NULL,
    trigger_price numeric(78,18),
    limit_price numeric(78,18),
    take_profit_price numeric(78,18),
    entry_price numeric(78,18),
    entry_tif text,
    close_price numeric(78,18),
    exit_quantity numeric(78,18),
    agent_address text NOT NULL,
    region text NOT NULL,
    status text NOT NULL,
    failure text,
    cancel_reason text,
    fired_at timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    expire_at timestamp with time zone,
    CONSTRAINT user_venue_spot_conditionals_fields_ck CHECK ((((kind = 'stop_limit'::text) AND (trigger_price IS NOT NULL) AND (limit_price IS NOT NULL) AND (take_profit_price IS NULL) AND (entry_price IS NULL) AND (expire_at IS NULL)) OR ((kind = 'stop_market'::text) AND (trigger_price IS NOT NULL) AND (limit_price IS NULL) AND (take_profit_price IS NULL) AND (entry_price IS NULL) AND (expire_at IS NULL)) OR ((kind = 'oco'::text) AND (trigger_price IS NOT NULL) AND (take_profit_price IS NOT NULL) AND (entry_price IS NULL) AND (expire_at IS NULL)) OR ((kind = 'bracket'::text) AND (trigger_price IS NOT NULL) AND (take_profit_price IS NOT NULL) AND (entry_price IS NOT NULL) AND (entry_tif IS NOT NULL) AND (expire_at IS NULL)) OR ((kind = 'oto'::text) AND (entry_price IS NOT NULL) AND (entry_tif IS NOT NULL) AND (close_price IS NOT NULL) AND (trigger_price IS NULL) AND (expire_at IS NULL)) OR ((kind = 'gtd'::text) AND (entry_price IS NOT NULL) AND (entry_tif = 'GTC'::text) AND (expire_at IS NOT NULL) AND (trigger_price IS NULL) AND (limit_price IS NULL) AND (take_profit_price IS NULL) AND (close_price IS NULL)))),
    CONSTRAINT user_venue_spot_conditionals_kind_ck CHECK ((kind = ANY (ARRAY['stop_limit'::text, 'stop_market'::text, 'oco'::text, 'bracket'::text, 'oto'::text, 'gtd'::text]))),
    CONSTRAINT user_venue_spot_conditionals_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_spot_conditionals_qty_ck CHECK ((quantity > (0)::numeric)),
    CONSTRAINT user_venue_spot_conditionals_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT user_venue_spot_conditionals_status_ck CHECK ((status = ANY (ARRAY['entry'::text, 'placing'::text, 'open'::text, 'armed'::text, 'firing'::text, 'cancelling'::text, 'fired'::text, 'filled'::text, 'failed'::text, 'cancelled'::text, 'expired'::text]))),
    CONSTRAINT user_venue_spot_conditionals_tif_ck CHECK (((entry_tif IS NULL) OR (entry_tif = ANY (ARRAY['GTC'::text, 'IOC'::text])))),
    CONSTRAINT user_venue_spot_conditionals_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.user_venue_trade_limits (
    user_id text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    mode text,
    per_hour integer,
    per_day integer,
    pending boolean DEFAULT false NOT NULL,
    pending_mode text,
    pending_per_hour integer,
    pending_per_day integer,
    pending_effective_at timestamp with time zone,
    counts_from timestamp with time zone,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT user_venue_trade_limits_counts_from_ck CHECK (((mode IS NULL) OR (counts_from IS NOT NULL))),
    CONSTRAINT user_venue_trade_limits_mode_ck CHECK (((mode IS NULL) OR (mode = ANY (ARRAY['advisory'::text, 'blocking'::text])))),
    CONSTRAINT user_venue_trade_limits_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT user_venue_trade_limits_pending_ck CHECK (((pending AND (pending_effective_at IS NOT NULL)) OR ((NOT pending) AND (pending_mode IS NULL) AND (pending_effective_at IS NULL)))),
    CONSTRAINT user_venue_trade_limits_pending_mode_ck CHECK (((pending_mode IS NULL) OR (pending_mode = ANY (ARRAY['advisory'::text, 'blocking'::text])))),
    CONSTRAINT user_venue_trade_limits_pending_per_day_ck CHECK (((pending_per_day IS NULL) OR ((pending_per_day >= 1) AND (pending_per_day <= 1000)))),
    CONSTRAINT user_venue_trade_limits_pending_per_hour_ck CHECK (((pending_per_hour IS NULL) OR ((pending_per_hour >= 1) AND (pending_per_hour <= 1000)))),
    CONSTRAINT user_venue_trade_limits_pending_terms_ck CHECK ((((pending_mode IS NULL) AND (pending_per_hour IS NULL) AND (pending_per_day IS NULL)) OR ((pending_mode IS NOT NULL) AND ((pending_per_hour IS NOT NULL) OR (pending_per_day IS NOT NULL))))),
    CONSTRAINT user_venue_trade_limits_per_day_ck CHECK (((per_day IS NULL) OR ((per_day >= 1) AND (per_day <= 1000)))),
    CONSTRAINT user_venue_trade_limits_per_hour_ck CHECK (((per_hour IS NULL) OR ((per_hour >= 1) AND (per_hour <= 1000)))),
    CONSTRAINT user_venue_trade_limits_terms_ck CHECK ((((mode IS NULL) AND (per_hour IS NULL) AND (per_day IS NULL)) OR ((mode IS NOT NULL) AND ((per_hour IS NOT NULL) OR (per_day IS NOT NULL))))),
    CONSTRAINT user_venue_trade_limits_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.venue_adl_acks (
    user_id uuid NOT NULL,
    venue_id text NOT NULL,
    version text NOT NULL,
    acknowledged_at timestamp with time zone NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT venue_adl_acks_version_ck CHECK (((length(version) >= 1) AND (length(version) <= 200)))
);

CREATE TABLE trade.venue_builder_fee_runs (
    venue_id text NOT NULL,
    last_complete_at timestamp with time zone,
    last_stop_at timestamp with time zone,
    last_stop jsonb
);

CREATE TABLE trade.venue_builder_fees (
    venue_id text NOT NULL,
    fill_id text NOT NULL,
    user_id text NOT NULL,
    owner text NOT NULL,
    sub_account text,
    asset_id text NOT NULL,
    amount text NOT NULL,
    filled_at timestamp with time zone NOT NULL,
    status text NOT NULL,
    refusal_code text,
    ledger_tx_id text,
    recorded_at timestamp with time zone NOT NULL,
    venue_account text NOT NULL,
    CONSTRAINT venue_builder_fees_account_ck CHECK ((venue_account ~ '^[^[:space:]:]+$'::text)),
    CONSTRAINT venue_builder_fees_amount_ck CHECK ((amount ~ '^[0-9]+(\.[0-9]+)?$'::text)),
    CONSTRAINT venue_builder_fees_outcome_ck CHECK ((((status = 'posted'::text) AND (ledger_tx_id IS NOT NULL) AND (refusal_code IS NULL)) OR ((status = 'refused'::text) AND (ledger_tx_id IS NULL) AND (refusal_code IS NOT NULL)) OR ((status = 'not_our_order'::text) AND (ledger_tx_id IS NULL) AND (refusal_code IS NULL)))),
    CONSTRAINT venue_builder_fees_status_ck CHECK ((status = ANY (ARRAY['posted'::text, 'refused'::text, 'not_our_order'::text]))),
    CONSTRAINT venue_builder_fees_user_ck CHECK ((length(btrim(user_id)) > 0))
);

CREATE TABLE trade.venue_convert_quotes (
    user_id text NOT NULL,
    quote_id text NOT NULL,
    venue_id text NOT NULL,
    test boolean NOT NULL,
    owner text NOT NULL,
    market text NOT NULL,
    side text NOT NULL,
    from_asset text NOT NULL,
    to_asset text NOT NULL,
    spend numeric(38,18) NOT NULL,
    size numeric(38,18) NOT NULL,
    best_price numeric(38,18) NOT NULL,
    best_as_of timestamp with time zone NOT NULL,
    limit_price numeric(38,18) NOT NULL,
    slippage_bps integer NOT NULL,
    builder_fee_bps numeric(38,18),
    builder_fee_known boolean NOT NULL,
    builder_fee_amount numeric(38,18),
    venue_fee_known boolean NOT NULL,
    venue_fee_amount numeric(38,18),
    venue_fee_asset text,
    fill_known boolean NOT NULL,
    fill_amount numeric(38,18),
    fill_average_price numeric(38,18),
    fresh_until timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL,
    cash_asset text,
    cash_coin text,
    cash_rate numeric(38,18),
    cash_coin_spend numeric(38,18),
    cash_label text,
    cash_test boolean,
    cash_accepted_at timestamp with time zone,
    CONSTRAINT venue_convert_quotes_best_ck CHECK ((best_price > (0)::numeric)),
    CONSTRAINT venue_convert_quotes_builder_fee_ck CHECK ((((side = 'buy'::text) AND (builder_fee_bps IS NULL) AND (NOT builder_fee_known) AND (builder_fee_amount IS NULL)) OR ((side = 'sell'::text) AND (builder_fee_bps IS NOT NULL) AND (builder_fee_bps >= (0)::numeric) AND ((builder_fee_known AND (builder_fee_amount IS NOT NULL) AND (builder_fee_amount >= (0)::numeric)) OR ((NOT builder_fee_known) AND (builder_fee_amount IS NULL)))))),
    CONSTRAINT venue_convert_quotes_cash_ck CHECK ((((cash_asset IS NULL) AND (cash_coin IS NULL) AND (cash_rate IS NULL) AND (cash_coin_spend IS NULL) AND (cash_label IS NULL) AND (cash_test IS NULL) AND (cash_accepted_at IS NULL)) OR ((cash_asset ~ '^[A-Z]{3}$'::text) AND (cash_coin IS NOT NULL) AND (cash_rate > (0)::numeric) AND (cash_coin_spend > (0)::numeric) AND (cash_label IS NOT NULL) AND (cash_test IS NOT NULL)))),
    CONSTRAINT venue_convert_quotes_fill_ck CHECK (((fill_known AND (fill_amount IS NOT NULL) AND (fill_amount >= (0)::numeric)) OR ((NOT fill_known) AND (fill_amount IS NULL) AND (fill_average_price IS NULL)))),
    CONSTRAINT venue_convert_quotes_id_ck CHECK ((quote_id ~ '^[A-Za-z0-9_-]{8,80}$'::text)),
    CONSTRAINT venue_convert_quotes_limit_ck CHECK ((limit_price > (0)::numeric)),
    CONSTRAINT venue_convert_quotes_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT venue_convert_quotes_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT venue_convert_quotes_size_ck CHECK ((size > (0)::numeric)),
    CONSTRAINT venue_convert_quotes_slippage_ck CHECK (((slippage_bps >= 1) AND (slippage_bps <= 5000))),
    CONSTRAINT venue_convert_quotes_spend_ck CHECK ((spend > (0)::numeric)),
    CONSTRAINT venue_convert_quotes_venue_ck CHECK (((length(btrim(venue_id)) >= 1) AND (length(btrim(venue_id)) <= 64))),
    CONSTRAINT venue_convert_quotes_venue_fee_ck CHECK (((venue_fee_known AND (venue_fee_amount IS NOT NULL) AND (venue_fee_asset IS NOT NULL)) OR ((NOT venue_fee_known) AND (venue_fee_amount IS NULL) AND (venue_fee_asset IS NULL))))
);

CREATE TABLE trade.venue_delisting_notices (
    notice_key text NOT NULL,
    approval_id text NOT NULL,
    venue_id text NOT NULL,
    symbol text NOT NULL,
    delists_at timestamp with time zone NOT NULL,
    scheduled_at timestamp with time zone NOT NULL,
    published_at timestamp with time zone,
    CONSTRAINT venue_delisting_notices_key_ck CHECK ((notice_key ~~ 'venue-delisting:%'::text))
);

CREATE TABLE trade.venue_grid_bots (
    bot_id text NOT NULL,
    user_id text NOT NULL,
    client_request_id text NOT NULL,
    request_hash text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    agent_address text NOT NULL,
    region text NOT NULL,
    symbol text NOT NULL,
    base_asset text NOT NULL,
    quote_asset text NOT NULL,
    lower_price numeric(38,18) NOT NULL,
    upper_price numeric(38,18) NOT NULL,
    grid_count integer NOT NULL,
    investment numeric(38,18) NOT NULL,
    levels jsonb NOT NULL,
    status text NOT NULL,
    status_reason text,
    created_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone NOT NULL,
    CONSTRAINT venue_grid_bots_bounds_ck CHECK (((lower_price > (0)::numeric) AND (lower_price < upper_price))),
    CONSTRAINT venue_grid_bots_count_ck CHECK ((grid_count >= 2)),
    CONSTRAINT venue_grid_bots_investment_ck CHECK ((investment > (0)::numeric)),
    CONSTRAINT venue_grid_bots_status_ck CHECK ((status = ANY (ARRAY['signing'::text, 'initializing'::text, 'running'::text, 'paused_range'::text, 'stopped'::text])))
);

CREATE TABLE trade.venue_grid_orders (
    order_key text NOT NULL,
    bot_id text NOT NULL,
    level_index integer NOT NULL,
    side text NOT NULL,
    cycle integer NOT NULL,
    price numeric(38,18) NOT NULL,
    qty numeric(38,18) NOT NULL,
    status text NOT NULL,
    filled numeric(38,18) DEFAULT 0 NOT NULL,
    venue_fee numeric(38,18) DEFAULT 0 NOT NULL,
    builder_fee numeric(38,18) DEFAULT 0 NOT NULL,
    fee_asset text,
    pair_profit numeric(38,18),
    placed_at timestamp with time zone NOT NULL,
    closed_at timestamp with time zone,
    CONSTRAINT venue_grid_orders_key_ck CHECK ((order_key ~~ (('grid:'::text || bot_id) || ':%'::text))),
    CONSTRAINT venue_grid_orders_side_ck CHECK ((side = ANY (ARRAY['buy'::text, 'sell'::text]))),
    CONSTRAINT venue_grid_orders_status_ck CHECK ((status = ANY (ARRAY['open'::text, 'filled'::text, 'partial'::text, 'cancelled'::text, 'refused'::text])))
);

CREATE TABLE trade.venue_listings (
    venue_id text NOT NULL,
    symbol text NOT NULL,
    version integer NOT NULL,
    change text NOT NULL,
    opens_at timestamp with time zone NOT NULL,
    delists_at timestamp with time zone,
    routing text NOT NULL,
    approval_id text NOT NULL,
    proposer_id text NOT NULL,
    approver_id text NOT NULL,
    executor_id text NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT venue_listings_change_ck CHECK ((change = ANY (ARRAY['listing'::text, 'routing'::text, 'delisting'::text]))),
    CONSTRAINT venue_listings_delists_after_open_ck CHECK (((delists_at IS NULL) OR (delists_at > opens_at))),
    CONSTRAINT venue_listings_routing_ck CHECK ((routing = ANY (ARRAY['show'::text, 'close_only'::text, 'stop'::text]))),
    CONSTRAINT venue_listings_symbol_ck CHECK (((length(btrim(symbol)) >= 1) AND (length(btrim(symbol)) <= 64))),
    CONSTRAINT venue_listings_two_people_ck CHECK ((proposer_id <> approver_id)),
    CONSTRAINT venue_listings_venue_ck CHECK (((length(btrim(venue_id)) >= 1) AND (length(btrim(venue_id)) <= 64))),
    CONSTRAINT venue_listings_version_ck CHECK ((version >= 1))
);

CREATE TABLE trade.venue_margin_samples (
    venue_id text NOT NULL,
    owner text NOT NULL,
    sub_account text DEFAULT ''::text NOT NULL,
    as_of timestamp with time zone NOT NULL,
    asset text NOT NULL,
    equity numeric(38,18) NOT NULL,
    maintenance_margin numeric(38,18) NOT NULL,
    margin_ratio numeric(38,18),
    cross_state text,
    CONSTRAINT venue_margin_samples_cross_state_check CHECK (((cross_state IS NULL) OR (cross_state = ANY (ARRAY['healthy'::text, 'margin_call'::text])))),
    CONSTRAINT venue_margin_samples_owner_check CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text))
);

CREATE TABLE trade.venue_routed_limits (
    venue_id text NOT NULL,
    symbol text NOT NULL,
    version integer NOT NULL,
    max_order_qty numeric(38,18) NOT NULL,
    max_order_notional numeric(38,18) NOT NULL,
    venue_max_order_qty numeric(38,18) NOT NULL,
    venue_max_order_notional numeric(38,18) NOT NULL,
    approval_id text NOT NULL,
    proposer_id text NOT NULL,
    approver_id text NOT NULL,
    executor_id text NOT NULL,
    reason text NOT NULL,
    recorded_at timestamp with time zone NOT NULL,
    CONSTRAINT venue_routed_limits_not_above_venue_ck CHECK (((max_order_qty <= venue_max_order_qty) AND (max_order_notional <= venue_max_order_notional))),
    CONSTRAINT venue_routed_limits_notional_ck CHECK ((max_order_notional > (0)::numeric)),
    CONSTRAINT venue_routed_limits_qty_ck CHECK ((max_order_qty > (0)::numeric)),
    CONSTRAINT venue_routed_limits_symbol_ck CHECK (((length(btrim(symbol)) >= 1) AND (length(btrim(symbol)) <= 64))),
    CONSTRAINT venue_routed_limits_two_people_ck CHECK ((proposer_id <> approver_id)),
    CONSTRAINT venue_routed_limits_venue_ck CHECK (((length(btrim(venue_id)) >= 1) AND (length(btrim(venue_id)) <= 64))),
    CONSTRAINT venue_routed_limits_version_ck CHECK ((version >= 1))
);

CREATE TABLE trade.venue_sell_quotes (
    quote_id text NOT NULL,
    user_id text NOT NULL,
    venue_id text NOT NULL,
    proof_level text NOT NULL,
    owner text NOT NULL,
    symbol text NOT NULL,
    base_asset text NOT NULL,
    quote_asset text NOT NULL,
    amount numeric(38,18) NOT NULL,
    fill_known boolean NOT NULL,
    fill_amount numeric(38,18),
    fill_average_price numeric(38,18),
    venue_fee_known boolean NOT NULL,
    venue_fee_amount numeric(38,18),
    venue_fee_asset text,
    builder_fee_known boolean NOT NULL,
    builder_fee_amount numeric(38,18),
    builder_fee_asset text,
    as_of timestamp with time zone NOT NULL,
    created_at timestamp with time zone NOT NULL,
    CONSTRAINT venue_sell_quotes_amount_ck CHECK ((amount > (0)::numeric)),
    CONSTRAINT venue_sell_quotes_builder_fee_ck CHECK (((builder_fee_known AND (builder_fee_amount IS NOT NULL) AND (builder_fee_amount >= (0)::numeric) AND (builder_fee_asset IS NOT NULL)) OR ((NOT builder_fee_known) AND (builder_fee_amount IS NULL) AND (builder_fee_asset IS NULL)))),
    CONSTRAINT venue_sell_quotes_fill_ck CHECK (((fill_known AND (fill_amount IS NOT NULL) AND (fill_amount >= (0)::numeric) AND (fill_amount <= amount) AND ((fill_amount = (0)::numeric) = (fill_average_price IS NULL))) OR ((NOT fill_known) AND (fill_amount IS NULL) AND (fill_average_price IS NULL)))),
    CONSTRAINT venue_sell_quotes_id_ck CHECK (((length(quote_id) >= 1) AND (length(quote_id) <= 200))),
    CONSTRAINT venue_sell_quotes_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT venue_sell_quotes_proof_ck CHECK ((proof_level = ANY (ARRAY['simulator'::text, 'partner-sandbox'::text, 'live'::text]))),
    CONSTRAINT venue_sell_quotes_venue_ck CHECK (((length(btrim(venue_id)) >= 1) AND (length(btrim(venue_id)) <= 64))),
    CONSTRAINT venue_sell_quotes_venue_fee_ck CHECK (((venue_fee_known AND (venue_fee_amount IS NOT NULL) AND (venue_fee_amount >= (0)::numeric) AND (venue_fee_asset IS NOT NULL)) OR ((NOT venue_fee_known) AND (venue_fee_amount IS NULL) AND (venue_fee_asset IS NULL))))
);

CREATE TABLE trade.venue_statement_exports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    request_key text NOT NULL,
    venue_id text NOT NULL,
    owner text NOT NULL,
    range_from timestamp with time zone NOT NULL,
    range_to timestamp with time zone NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    file text,
    sha256 text,
    order_rows integer,
    trade_rows integer,
    movement_rows integer,
    error_code text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    liquidation_rows integer,
    CONSTRAINT venue_statement_exports_key_ck CHECK (((char_length(request_key) >= 8) AND (char_length(request_key) <= 128))),
    CONSTRAINT venue_statement_exports_liquidation_rows_check CHECK (((liquidation_rows IS NULL) OR (liquidation_rows >= 0))),
    CONSTRAINT venue_statement_exports_owner_ck CHECK ((owner ~ '^0x[0-9a-f]{40}$'::text)),
    CONSTRAINT venue_statement_exports_range_ck CHECK ((range_to > range_from)),
    CONSTRAINT venue_statement_exports_state_ck CHECK ((((status = 'pending'::text) AND (file IS NULL) AND (sha256 IS NULL) AND (error_code IS NULL) AND (finished_at IS NULL)) OR ((status = 'finished'::text) AND (file IS NOT NULL) AND (sha256 ~ '^[0-9a-f]{64}$'::text) AND (error_code IS NULL) AND (order_rows >= 0) AND (trade_rows >= 0) AND (movement_rows >= 0) AND (finished_at IS NOT NULL)) OR ((status = 'failed'::text) AND (file IS NULL) AND (error_code IS NOT NULL) AND (finished_at IS NOT NULL))))
);

CREATE TABLE trade.vip_application_events (
    id bigint NOT NULL,
    application_id uuid NOT NULL,
    status text NOT NULL,
    actor_id text NOT NULL,
    actor_role text NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    approver_id text,
    approval_id text,
    CONSTRAINT vip_application_events_actor_ck CHECK ((length(btrim(actor_id)) > 0)),
    CONSTRAINT vip_application_events_four_eyes_ck CHECK ((((approver_id IS NULL) AND (approval_id IS NULL)) OR ((approver_id IS NOT NULL) AND (approval_id IS NOT NULL) AND (lower(btrim(approver_id)) <> lower(btrim(actor_id)))))),
    CONSTRAINT vip_application_events_reason_ck CHECK (((reason IS NULL) OR ((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 1000)))),
    CONSTRAINT vip_application_events_role_ck CHECK ((actor_role = ANY (ARRAY['applicant'::text, 'compliance'::text]))),
    CONSTRAINT vip_application_events_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'approved_no_trial'::text, 'rejected'::text])))
);

CREATE SEQUENCE trade.vip_application_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE trade.vip_application_events_id_seq OWNED BY trade.vip_application_events.id;

CREATE TABLE trade.vip_applications (
    id uuid NOT NULL,
    user_id uuid NOT NULL,
    request_id text NOT NULL,
    request_key text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    proof_file_name text NOT NULL,
    proof_content_type text NOT NULL,
    proof_byte_length integer NOT NULL,
    proof_sha256 text NOT NULL,
    proof_ciphertext bytea NOT NULL,
    proof_nonce bytea NOT NULL,
    note text,
    schedule_version text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vip_applications_byte_length_ck CHECK ((proof_byte_length >= 1)),
    CONSTRAINT vip_applications_file_name_ck CHECK (((length(proof_file_name) >= 1) AND (length(proof_file_name) <= 200))),
    CONSTRAINT vip_applications_nonce_ck CHECK ((octet_length(proof_nonce) = 12)),
    CONSTRAINT vip_applications_note_ck CHECK (((note IS NULL) OR ((length(note) >= 1) AND (length(note) <= 1000)))),
    CONSTRAINT vip_applications_request_id_ck CHECK ((request_id ~ '^[A-Za-z0-9._:-]{8,64}$'::text)),
    CONSTRAINT vip_applications_request_key_ck CHECK ((request_key = ((('vip-application:'::text || (user_id)::text) || ':'::text) || request_id))),
    CONSTRAINT vip_applications_sha256_ck CHECK ((proof_sha256 ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT vip_applications_status_ck CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'approved_no_trial'::text, 'rejected'::text])))
);

CREATE TABLE trade.vip_trials (
    id uuid NOT NULL,
    trial_key text NOT NULL,
    user_id uuid NOT NULL,
    application_id uuid NOT NULL,
    tier_id text NOT NULL,
    days integer NOT NULL,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    schedule_version text NOT NULL,
    granted_by text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT vip_trials_days_ck CHECK (((days >= 1) AND (days <= 366))),
    CONSTRAINT vip_trials_granted_by_ck CHECK ((length(btrim(granted_by)) > 0)),
    CONSTRAINT vip_trials_key_ck CHECK ((trial_key = ((('vip-trial:'::text || (user_id)::text) || ':'::text) || (application_id)::text))),
    CONSTRAINT vip_trials_span_ck CHECK ((ends_at = (starts_at + make_interval(hours => (days * 24))))),
    CONSTRAINT vip_trials_tier_ck CHECK (((length(btrim(tier_id)) > 0) AND (tier_id <> 'regular'::text)))
);

ALTER TABLE ONLY trade.builder_mode_alerts ALTER COLUMN id SET DEFAULT nextval('trade.builder_mode_alerts_id_seq'::regclass);

ALTER TABLE ONLY trade.builder_recovery_records ALTER COLUMN id SET DEFAULT nextval('trade.builder_recovery_records_id_seq'::regclass);

ALTER TABLE ONLY trade.chart_feed_controls ALTER COLUMN id SET DEFAULT nextval('trade.chart_feed_controls_id_seq'::regclass);

ALTER TABLE ONLY trade.feed_events ALTER COLUMN id SET DEFAULT nextval('trade.feed_events_id_seq'::regclass);

ALTER TABLE ONLY trade.funding_period_skips ALTER COLUMN id SET DEFAULT nextval('trade.funding_period_skips_id_seq'::regclass);

ALTER TABLE ONLY trade.history_venue_book_snapshots ALTER COLUMN sequence SET DEFAULT nextval('trade.history_venue_book_snapshots_sequence_seq'::regclass);

ALTER TABLE ONLY trade.history_venue_prints ALTER COLUMN sequence SET DEFAULT nextval('trade.history_venue_prints_sequence_seq'::regclass);

ALTER TABLE ONLY trade.order_events ALTER COLUMN id SET DEFAULT nextval('trade.order_events_id_seq'::regclass);

ALTER TABLE ONLY trade.quant_live_run_events ALTER COLUMN n SET DEFAULT nextval('trade.quant_live_run_events_n_seq'::regclass);

ALTER TABLE ONLY trade.vip_application_events ALTER COLUMN id SET DEFAULT nextval('trade.vip_application_events_id_seq'::regclass);

INSERT INTO trade.market_status_history_origin (id, history_starts_at) VALUES
	(1, now());

INSERT INTO trade.markets (id, symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, max_qty, min_notional, status, maker_bps, taker_bps, listed_at, created_at, updated_at, asset_class, quote_unit, unit_size, pip_size, schedule, planes, display_name, paper, option_type, option_style, option_strike, option_expiry_at, settlement_fixing, futures_contract_style, futures_expiry_at, futures_settlement_fixing, test, test_fixture, contract_size, futures_family, futures_settle_asset, delists_at, opening_window_ends_at, zone, zone_order_cap) VALUES
	(gen_random_uuid(), 'BTC/USDT', 'BTC', 'USDT', 'spot', 0.010000000000000000, 0.000010000000000000, 0.000010000000000000, NULL, 5.000000000000000000, 'active', 10, 20, now(), now(), now(), 'crypto', 'unit', 1.000000000000000000, NULL, 'crypto-24x7', '{fiat,protocol}', 'Bitcoin', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'ETH/USDT', 'ETH', 'USDT', 'spot', 0.010000000000000000, 0.000100000000000000, 0.000100000000000000, NULL, 5.000000000000000000, 'active', 10, 20, now(), now(), now(), 'crypto', 'unit', 1.000000000000000000, NULL, 'crypto-24x7', '{fiat,protocol}', 'Ether', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'BTC/USDC', 'BTC', 'USDC', 'spot', 0.010000000000000000, 0.000010000000000000, 0.000010000000000000, NULL, 5.000000000000000000, 'active', 10, 20, now(), now(), now(), 'crypto', 'unit', 1.000000000000000000, NULL, 'crypto-24x7', '{fiat,protocol}', 'Bitcoin', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'ETH/USDC', 'ETH', 'USDC', 'spot', 0.010000000000000000, 0.000100000000000000, 0.000100000000000000, NULL, 5.000000000000000000, 'active', 10, 20, now(), now(), now(), 'crypto', 'unit', 1.000000000000000000, NULL, 'crypto-24x7', '{fiat,protocol}', 'Ether', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'IFC/USDT', 'IFC', 'USDT', 'spot', 0.000100000000000000, 0.010000000000000000, 0.010000000000000000, NULL, 5.000000000000000000, 'active', 10, 20, now(), now(), now(), 'crypto', 'unit', 1.000000000000000000, NULL, 'crypto-24x7', '{fiat,protocol}', 'INTAFACED Coin', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'XAU/USD', 'XAU', 'USD', 'spot', 0.010000000000000000, 0.010000000000000000, 0.010000000000000000, NULL, 10.000000000000000000, 'active', 15, 25, now(), now(), now(), 'commodity', 'troy_ounce', 1.000000000000000000, 0.010000000000000000, 'cme-globex', '{fiat}', 'Gold', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'XAG/USD', 'XAG', 'USD', 'spot', 0.001000000000000000, 0.100000000000000000, 0.100000000000000000, NULL, 10.000000000000000000, 'active', 15, 25, now(), now(), now(), 'commodity', 'troy_ounce', 1.000000000000000000, 0.010000000000000000, 'cme-globex', '{fiat}', 'Silver', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'WTI/USD', 'WTI', 'USD', 'spot', 0.010000000000000000, 1.000000000000000000, 1.000000000000000000, NULL, 10.000000000000000000, 'active', 15, 25, now(), now(), now(), 'commodity', 'barrel', 1.000000000000000000, 0.010000000000000000, 'cme-globex', '{fiat}', 'Crude Oil (WTI)', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'BRENT/USD', 'BRENT', 'USD', 'spot', 0.010000000000000000, 1.000000000000000000, 1.000000000000000000, NULL, 10.000000000000000000, 'active', 15, 25, now(), now(), now(), 'commodity', 'barrel', 1.000000000000000000, 0.010000000000000000, 'cme-globex', '{fiat}', 'Crude Oil (Brent)', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'NATGAS/USD', 'NATGAS', 'USD', 'spot', 0.001000000000000000, 10.000000000000000000, 10.000000000000000000, NULL, 10.000000000000000000, 'active', 15, 25, now(), now(), now(), 'commodity', 'mmbtu', 1.000000000000000000, 0.001000000000000000, 'cme-globex', '{fiat}', 'Natural Gas', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'EUR/USD', 'EUR', 'USD', 'spot', 0.000010000000000000, 1000.000000000000000000, 1000.000000000000000000, NULL, 1000.000000000000000000, 'active', 5, 10, now(), now(), now(), 'forex', 'unit', 1.000000000000000000, 0.000100000000000000, 'fx-global', '{fiat}', 'Euro', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'GBP/USD', 'GBP', 'USD', 'spot', 0.000010000000000000, 1000.000000000000000000, 1000.000000000000000000, NULL, 1000.000000000000000000, 'active', 5, 10, now(), now(), now(), 'forex', 'unit', 1.000000000000000000, 0.000100000000000000, 'fx-global', '{fiat}', 'Pound Sterling', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'USD/JPY', 'USD', 'JPY', 'spot', 0.001000000000000000, 1000.000000000000000000, 1000.000000000000000000, NULL, 1000.000000000000000000, 'active', 5, 10, now(), now(), now(), 'forex', 'unit', 1.000000000000000000, 0.010000000000000000, 'fx-global', '{fiat}', 'US Dollar', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'AUD/USD', 'AUD', 'USD', 'spot', 0.000010000000000000, 1000.000000000000000000, 1000.000000000000000000, NULL, 1000.000000000000000000, 'active', 5, 10, now(), now(), now(), 'forex', 'unit', 1.000000000000000000, 0.000100000000000000, 'fx-global', '{fiat}', 'Australian Dollar', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'USD/CHF', 'USD', 'CHF', 'spot', 0.000010000000000000, 1000.000000000000000000, 1000.000000000000000000, NULL, 1000.000000000000000000, 'active', 5, 10, now(), now(), now(), 'forex', 'unit', 1.000000000000000000, 0.000100000000000000, 'fx-global', '{fiat}', 'US Dollar', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL),
	(gen_random_uuid(), 'USD/CAD', 'USD', 'CAD', 'spot', 0.000010000000000000, 1000.000000000000000000, 1000.000000000000000000, NULL, 1000.000000000000000000, 'active', 5, 10, now(), now(), now(), 'forex', 'unit', 1.000000000000000000, 0.000100000000000000, 'fx-global', '{fiat}', 'US Dollar', false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, false, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL);

ALTER TABLE ONLY trade.account_control_history
    ADD CONSTRAINT account_control_history_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY trade.account_control_requests
    ADD CONSTRAINT account_control_requests_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY trade.account_position_modes
    ADD CONSTRAINT account_position_modes_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY trade.account_restrictions
    ADD CONSTRAINT account_restrictions_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY trade.adl_action_disclosures
    ADD CONSTRAINT adl_action_disclosures_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY trade.adl_disclosure_acks
    ADD CONSTRAINT adl_disclosure_acks_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY trade.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_fill_id_key UNIQUE (fill_id);

ALTER TABLE ONLY trade.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_pkey PRIMARY KEY (fee_event_id);

ALTER TABLE ONLY trade.algo_parents
    ADD CONSTRAINT algo_parents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.algo_scheduler_heartbeat
    ADD CONSTRAINT algo_scheduler_heartbeat_pkey PRIMARY KEY (instance_id);

ALTER TABLE ONLY trade.builder_mode_alerts
    ADD CONSTRAINT builder_mode_alerts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.builder_recovery_records
    ADD CONSTRAINT builder_recovery_records_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.cancel_all_after
    ADD CONSTRAINT cancel_all_after_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY trade.chart_data_class
    ADD CONSTRAINT chart_data_class_pkey PRIMARY KEY (symbol, version);

ALTER TABLE ONLY trade.chart_feed_controls
    ADD CONSTRAINT chart_feed_controls_approval_uq UNIQUE (approval_id);

ALTER TABLE ONLY trade.chart_feed_controls
    ADD CONSTRAINT chart_feed_controls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.chart_feed_controls
    ADD CONSTRAINT chart_feed_controls_version_uq UNIQUE (symbol, version);

ALTER TABLE ONLY trade.chart_feed_state
    ADD CONSTRAINT chart_feed_state_pkey PRIMARY KEY (symbol);

ALTER TABLE ONLY trade.chart_owner_values
    ADD CONSTRAINT chart_owner_values_pkey PRIMARY KEY (version);

ALTER TABLE ONLY trade.convert_limits
    ADD CONSTRAINT convert_limits_client_uq UNIQUE (user_id, client_limit_id);

ALTER TABLE ONLY trade.convert_limits
    ADD CONSTRAINT convert_limits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.convert_quotes
    ADD CONSTRAINT convert_quotes_pkey PRIMARY KEY (quote_id);

ALTER TABLE ONLY trade.copy_bots_pause_requests
    ADD CONSTRAINT copy_bots_pause_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.copy_bots_pauses
    ADD CONSTRAINT copy_bots_pauses_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.copy_close_orders
    ADD CONSTRAINT copy_close_orders_pkey PRIMARY KEY (close_key);

ALTER TABLE ONLY trade.copy_disclosure_acceptances
    ADD CONSTRAINT copy_disclosure_acceptances_pkey PRIMARY KEY (follower_id, version);

ALTER TABLE ONLY trade.copy_fee_share_funds
    ADD CONSTRAINT copy_fee_share_funds_pkey PRIMARY KEY (venue_id, claim_id);

ALTER TABLE ONLY trade.copy_follow_reserves
    ADD CONSTRAINT copy_follow_reserves_follow_id_key UNIQUE (follow_id);

ALTER TABLE ONLY trade.copy_follow_reserves
    ADD CONSTRAINT copy_follow_reserves_pkey PRIMARY KEY (reserve_key);

ALTER TABLE ONLY trade.copy_follows
    ADD CONSTRAINT copy_follows_pkey PRIMARY KEY (follow_id);

ALTER TABLE ONLY trade.copy_lead_applications
    ADD CONSTRAINT copy_lead_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.copy_lead_criteria
    ADD CONSTRAINT copy_lead_criteria_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.copy_lead_orders
    ADD CONSTRAINT copy_lead_orders_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY trade.copy_leader_events
    ADD CONSTRAINT copy_leader_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY trade.copy_leader_fixtures
    ADD CONSTRAINT copy_leader_fixtures_pkey PRIMARY KEY (leader_id);

ALTER TABLE ONLY trade.copy_leader_listing_audit
    ADD CONSTRAINT copy_leader_listing_audit_pkey PRIMARY KEY (audit_id);

ALTER TABLE ONLY trade.copy_leader_listings
    ADD CONSTRAINT copy_leader_listings_leader_user_id_key UNIQUE (leader_user_id);

ALTER TABLE ONLY trade.copy_leader_listings
    ADD CONSTRAINT copy_leader_listings_pkey PRIMARY KEY (leader_ref);

ALTER TABLE ONLY trade.copy_leader_ops_requests
    ADD CONSTRAINT copy_leader_ops_requests_pkey PRIMARY KEY (client_request_id);

ALTER TABLE ONLY trade.copy_mirror_events
    ADD CONSTRAINT copy_mirror_events_pkey PRIMARY KEY (event_id);

ALTER TABLE ONLY trade.copy_mirrored_fills
    ADD CONSTRAINT copy_mirrored_fills_pkey PRIMARY KEY (follow_id, fill_id);

ALTER TABLE ONLY trade.copy_period_stats
    ADD CONSTRAINT copy_period_stats_pkey PRIMARY KEY (pair_key);

ALTER TABLE ONLY trade.copy_placed_mirrors
    ADD CONSTRAINT copy_placed_mirrors_pkey PRIMARY KEY (follow_id, fill_id);

ALTER TABLE ONLY trade.copy_settled_fee_shares
    ADD CONSTRAINT copy_settled_fee_shares_pkey PRIMARY KEY (follow_id, fill_id);

ALTER TABLE ONLY trade.copy_venue_follows
    ADD CONSTRAINT copy_venue_follows_pkey PRIMARY KEY (follow_id);

ALTER TABLE ONLY trade.derivatives_eligibility_assessments
    ADD CONSTRAINT derivatives_eligibility_assessments_pkey PRIMARY KEY (user_id, submission_id);

ALTER TABLE ONLY trade.derivatives_eligibility_rules
    ADD CONSTRAINT derivatives_eligibility_rules_pkey PRIMARY KEY (version);

ALTER TABLE ONLY trade.fee_schedule_versions
    ADD CONSTRAINT fee_schedule_versions_approval_id_key UNIQUE (approval_id);

ALTER TABLE ONLY trade.fee_schedule_versions
    ADD CONSTRAINT fee_schedule_versions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.fee_schedule_versions
    ADD CONSTRAINT fee_schedule_versions_version_key UNIQUE (version);

ALTER TABLE ONLY trade.fee_tier_snapshot_runs
    ADD CONSTRAINT fee_tier_snapshot_runs_pkey PRIMARY KEY (instant);

ALTER TABLE ONLY trade.fee_tier_snapshots
    ADD CONSTRAINT fee_tier_snapshots_pkey PRIMARY KEY (key);

ALTER TABLE ONLY trade.feed_events
    ADD CONSTRAINT feed_events_pkey PRIMARY KEY (id);

ALTER TABLE trade.fills
    ADD CONSTRAINT fills_fee_fallback_ck CHECK (((fee_fallback IS NULL) OR (fee_fallback ~ '^trade\.fee_ifc_[a-z_]{1,40}$'::text))) NOT VALID;

ALTER TABLE trade.fills
    ADD CONSTRAINT fills_maker_rebate_ck CHECK ((((rebate_bps IS NULL) AND (rebate_amount IS NULL) AND (rebate_asset IS NULL)) OR ((liquidity = 'maker'::trade.liquidity) AND (fee_amount = (0)::numeric) AND (rebate_bps > 0) AND (rebate_amount > (0)::numeric) AND (rebate_asset IS NOT NULL)))) NOT VALID;

ALTER TABLE ONLY trade.fills
    ADD CONSTRAINT fills_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.funding_index_sources
    ADD CONSTRAINT funding_index_sources_market_id_version_key UNIQUE (market_id, version);

ALTER TABLE ONLY trade.funding_index_sources
    ADD CONSTRAINT funding_index_sources_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.funding_params
    ADD CONSTRAINT funding_params_market_id_version_key UNIQUE (market_id, version);

ALTER TABLE ONLY trade.funding_params
    ADD CONSTRAINT funding_params_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.funding_period_membership
    ADD CONSTRAINT funding_period_membership_pkey PRIMARY KEY (period_id);

ALTER TABLE ONLY trade.funding_period_rates
    ADD CONSTRAINT funding_period_rates_pkey PRIMARY KEY (period_id);

ALTER TABLE ONLY trade.funding_period_skips
    ADD CONSTRAINT funding_period_skips_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.funding_periods
    ADD CONSTRAINT funding_periods_pkey PRIMARY KEY (period_id);

ALTER TABLE ONLY trade.funding_rate_periods
    ADD CONSTRAINT funding_rate_periods_pkey PRIMARY KEY (period_id);

ALTER TABLE ONLY trade.funding_rate_samples
    ADD CONSTRAINT funding_rate_samples_pkey PRIMARY KEY (market_id, sampled_at);

ALTER TABLE ONLY trade.funding_shortfalls
    ADD CONSTRAINT funding_shortfalls_pkey PRIMARY KEY (period_id, payer_position_id, payee_position_id, reason);

ALTER TABLE ONLY trade.futures_adl_pairs
    ADD CONSTRAINT futures_adl_pairs_pkey PRIMARY KEY (pair_id);

ALTER TABLE ONLY trade.futures_conditional_orders
    ADD CONSTRAINT futures_conditional_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.futures_conditional_orders
    ADD CONSTRAINT futures_conditional_orders_trigger_key_uq UNIQUE (trigger_key);

ALTER TABLE ONLY trade.futures_conditional_orders
    ADD CONSTRAINT futures_conditional_orders_user_client_uq UNIQUE (user_id, client_order_id);

ALTER TABLE ONLY trade.futures_entry_protection
    ADD CONSTRAINT futures_entry_protection_order_uq UNIQUE (user_id, market_id, client_order_id);

ALTER TABLE ONLY trade.futures_entry_protection
    ADD CONSTRAINT futures_entry_protection_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.futures_expiry_schedule
    ADD CONSTRAINT futures_expiry_schedule_pkey PRIMARY KEY (version);

ALTER TABLE ONLY trade.futures_fill_waits
    ADD CONSTRAINT futures_fill_waits_pkey PRIMARY KEY (market_id, engine_sequence, maker_order_id, taker_order_id);

ALTER TABLE ONLY trade.futures_mark_samples
    ADD CONSTRAINT futures_mark_samples_pkey PRIMARY KEY (market_id, observed_at);

ALTER TABLE ONLY trade.futures_open_requests
    ADD CONSTRAINT futures_open_requests_pkey PRIMARY KEY (user_id, market_id, client_open_id);

ALTER TABLE ONLY trade.futures_order_fills
    ADD CONSTRAINT futures_order_fills_order_seq_uniq UNIQUE (order_id, engine_sequence);

ALTER TABLE ONLY trade.futures_order_fills
    ADD CONSTRAINT futures_order_fills_pkey PRIMARY KEY (fill_key);

ALTER TABLE ONLY trade.futures_orders
    ADD CONSTRAINT futures_orders_client_uniq UNIQUE (user_id, market_id, client_order_id);

ALTER TABLE ONLY trade.futures_orders
    ADD CONSTRAINT futures_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.futures_payouts
    ADD CONSTRAINT futures_payouts_pkey PRIMARY KEY (profit_id);

ALTER TABLE ONLY trade.futures_price_band_changes
    ADD CONSTRAINT futures_price_band_changes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.futures_price_band_current
    ADD CONSTRAINT futures_price_band_current_pkey PRIMARY KEY (market_id);

ALTER TABLE ONLY trade.futures_protection_requests
    ADD CONSTRAINT futures_protection_requests_pkey PRIMARY KEY (user_id, client_request_id);

ALTER TABLE ONLY trade.futures_reverse_requests
    ADD CONSTRAINT futures_reverse_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.futures_reverse_requests
    ADD CONSTRAINT futures_reverse_requests_request_uq UNIQUE (user_id, client_request_id);

ALTER TABLE ONLY trade.futures_risk_stops
    ADD CONSTRAINT futures_risk_stops_pkey PRIMARY KEY (position_id);

ALTER TABLE ONLY trade.grid_bot_orders
    ADD CONSTRAINT grid_bot_orders_pair_uq UNIQUE (bot_id, level_index, side, cycle);

ALTER TABLE ONLY trade.grid_bot_orders
    ADD CONSTRAINT grid_bot_orders_pkey PRIMARY KEY (client_order_id);

ALTER TABLE ONLY trade.grid_bot_reserves
    ADD CONSTRAINT grid_bot_reserves_bot_id_key UNIQUE (bot_id);

ALTER TABLE ONLY trade.grid_bot_reserves
    ADD CONSTRAINT grid_bot_reserves_pkey PRIMARY KEY (reserve_key);

ALTER TABLE ONLY trade.grid_bot_top_ups
    ADD CONSTRAINT grid_bot_top_ups_pkey PRIMARY KEY (top_up_key);

ALTER TABLE ONLY trade.grid_bot_withdrawals
    ADD CONSTRAINT grid_bot_withdrawals_pkey PRIMARY KEY (withdrawal_key);

ALTER TABLE ONLY trade.grid_bots
    ADD CONSTRAINT grid_bots_pkey PRIMARY KEY (bot_id);

ALTER TABLE ONLY trade.grid_bots
    ADD CONSTRAINT grid_bots_request_uq UNIQUE (user_id, client_request_id);

ALTER TABLE ONLY trade.history_book_snapshots
    ADD CONSTRAINT history_book_snapshots_market_seq_at_uq UNIQUE (market_id, sequence, captured_at);

ALTER TABLE ONLY trade.history_book_snapshots
    ADD CONSTRAINT history_book_snapshots_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.history_corrections
    ADD CONSTRAINT history_corrections_dataset_range_sup_uq UNIQUE (dataset_id, sequence_from, sequence_to, superseding_dataset_id);

ALTER TABLE ONLY trade.history_corrections
    ADD CONSTRAINT history_corrections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.history_datasets
    ADD CONSTRAINT history_datasets_dataset_key_key UNIQUE (dataset_key);

ALTER TABLE ONLY trade.history_datasets
    ADD CONSTRAINT history_datasets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.history_venue_book_snapshots
    ADD CONSTRAINT history_venue_book_snapshots_pkey PRIMARY KEY (sequence);

ALTER TABLE ONLY trade.history_venue_gaps
    ADD CONSTRAINT history_venue_gaps_pkey PRIMARY KEY (venue_id, symbol, before_sequence);

ALTER TABLE ONLY trade.history_venue_prints
    ADD CONSTRAINT history_venue_prints_pkey PRIMARY KEY (sequence);

ALTER TABLE ONLY trade.history_venue_prints
    ADD CONSTRAINT history_venue_prints_trade_uq UNIQUE (venue_id, symbol, trade_id);

ALTER TABLE ONLY trade.history_venue_reads
    ADD CONSTRAINT history_venue_reads_pkey PRIMARY KEY (venue_id, symbol, day);

ALTER TABLE ONLY trade.launch_liquidity_plans
    ADD CONSTRAINT launch_liquidity_plans_pkey PRIMARY KEY (market_id, version);

ALTER TABLE ONLY trade.liquidation_attempts
    ADD CONSTRAINT liquidation_attempts_pkey PRIMARY KEY (liquidation_id);

ALTER TABLE ONLY trade.liquidation_rungs
    ADD CONSTRAINT liquidation_rungs_pkey PRIMARY KEY (rung_id);

ALTER TABLE ONLY trade.maker_clawbacks
    ADD CONSTRAINT maker_clawbacks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.maker_programme_members
    ADD CONSTRAINT maker_programme_members_pkey PRIMARY KEY (account_id);

ALTER TABLE ONLY trade.maker_programme_terms
    ADD CONSTRAINT maker_programme_terms_pkey PRIMARY KEY (version);

ALTER TABLE ONLY trade.market_lifecycle_evidence
    ADD CONSTRAINT market_lifecycle_evidence_pkey PRIMARY KEY (evidence_id);

ALTER TABLE ONLY trade.market_status_history_origin
    ADD CONSTRAINT market_status_history_origin_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.market_status_transitions
    ADD CONSTRAINT market_status_transitions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.markets
    ADD CONSTRAINT markets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.oco_leg_end
    ADD CONSTRAINT oco_leg_end_pkey PRIMARY KEY (parent_id, leg);

ALTER TABLE ONLY trade.operation_intents
    ADD CONSTRAINT operation_intents_pkey PRIMARY KEY (user_id, business_id);

ALTER TABLE ONLY trade.operator_audit
    ADD CONSTRAINT operator_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.operator_export_jobs
    ADD CONSTRAINT operator_export_jobs_client_request_id_key UNIQUE (client_request_id);

ALTER TABLE ONLY trade.operator_export_jobs
    ADD CONSTRAINT operator_export_jobs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.operator_mm_seed
    ADD CONSTRAINT operator_mm_seed_market_id_version_key UNIQUE (market_id, version);

ALTER TABLE ONLY trade.operator_mm_seed
    ADD CONSTRAINT operator_mm_seed_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.operator_premarket_params
    ADD CONSTRAINT operator_premarket_params_market_id_version_key UNIQUE (market_id, version);

ALTER TABLE ONLY trade.operator_premarket_params
    ADD CONSTRAINT operator_premarket_params_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.operator_reconcile_sweeps
    ADD CONSTRAINT operator_reconcile_sweeps_client_request_id_key UNIQUE (client_request_id);

ALTER TABLE ONLY trade.operator_reconcile_sweeps
    ADD CONSTRAINT operator_reconcile_sweeps_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.operator_requests
    ADD CONSTRAINT operator_requests_pkey PRIMARY KEY (client_request_id);

ALTER TABLE ONLY trade.operator_risk_limits
    ADD CONSTRAINT operator_risk_limits_market_id_version_key UNIQUE (market_id, version);

ALTER TABLE ONLY trade.operator_risk_limits
    ADD CONSTRAINT operator_risk_limits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.operator_sweep_sightings
    ADD CONSTRAINT operator_sweep_sightings_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY trade.order_bracket_intent
    ADD CONSTRAINT order_bracket_intent_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY trade.order_events
    ADD CONSTRAINT order_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.order_iceberg_display
    ADD CONSTRAINT order_iceberg_display_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY trade.order_oco_intent
    ADD CONSTRAINT order_oco_intent_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY trade.order_replace_requests
    ADD CONSTRAINT order_replace_requests_pkey PRIMARY KEY (user_id, market_id, client_order_id);

ALTER TABLE ONLY trade.order_stop_trigger
    ADD CONSTRAINT order_stop_trigger_pkey PRIMARY KEY (order_id);

ALTER TABLE trade.orders
    ADD CONSTRAINT orders_fee_currency_ck CHECK ((((fee_currency IS NULL) AND (fee_ifc_discount_bps IS NULL)) OR ((fee_currency ~ '^[A-Z0-9]{2,12}$'::text) AND ((fee_ifc_discount_bps >= 0) AND (fee_ifc_discount_bps <= 9999))))) NOT VALID;

ALTER TABLE trade.orders
    ADD CONSTRAINT orders_fee_tier_ck CHECK (((length(fee_tier) >= 1) AND (length(fee_tier) <= 64))) NOT VALID;

ALTER TABLE ONLY trade.orders
    ADD CONSTRAINT orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.otc_desk_quotes
    ADD CONSTRAINT otc_desk_quotes_pkey PRIMARY KEY (quote_id);

ALTER TABLE ONLY trade.own_funds_sweeps
    ADD CONSTRAINT own_funds_sweeps_pkey PRIMARY KEY (key);

ALTER TABLE ONLY trade.paper_option_accounts
    ADD CONSTRAINT paper_option_accounts_pkey PRIMARY KEY (user_id);

ALTER TABLE ONLY trade.paper_option_orders
    ADD CONSTRAINT paper_option_orders_pkey PRIMARY KEY (order_id);

ALTER TABLE ONLY trade.paper_option_positions
    ADD CONSTRAINT paper_option_positions_pkey PRIMARY KEY (user_id, market_id);

ALTER TABLE ONLY trade.position_close_batches
    ADD CONSTRAINT position_close_batches_pkey PRIMARY KEY (user_id, client_batch_id);

ALTER TABLE ONLY trade.position_close_intents
    ADD CONSTRAINT position_close_intents_pkey PRIMARY KEY (user_id, client_close_id);

ALTER TABLE ONLY trade.position_closed_at_backfill
    ADD CONSTRAINT position_closed_at_backfill_pkey PRIMARY KEY (position_id);

ALTER TABLE ONLY trade.position_funding_applied
    ADD CONSTRAINT position_funding_applied_pkey PRIMARY KEY (position_id, period_id);

ALTER TABLE ONLY trade.position_margin_adjustments
    ADD CONSTRAINT position_margin_adjustments_pkey PRIMARY KEY (position_id, client_adjustment_id);

ALTER TABLE ONLY trade.position_margin_calls
    ADD CONSTRAINT position_margin_calls_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.positions
    ADD CONSTRAINT positions_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.quant_live_halt_requests
    ADD CONSTRAINT quant_live_halt_requests_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.quant_live_halts
    ADD CONSTRAINT quant_live_halts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.quant_live_run_events
    ADD CONSTRAINT quant_live_run_events_pkey PRIMARY KEY (user_id, run_id, n);

ALTER TABLE ONLY trade.quant_live_run_orders
    ADD CONSTRAINT quant_live_run_orders_pkey PRIMARY KEY (user_id, run_id, seq);

ALTER TABLE ONLY trade.quant_live_runs
    ADD CONSTRAINT quant_live_runs_pkey PRIMARY KEY (user_id, run_id);

ALTER TABLE ONLY trade.recurring_buy_orders
    ADD CONSTRAINT recurring_buy_orders_pkey PRIMARY KEY (order_key);

ALTER TABLE ONLY trade.recurring_buy_rules
    ADD CONSTRAINT recurring_buy_rules_pkey PRIMARY KEY (rule_id);

ALTER TABLE ONLY trade.recurring_buy_rules
    ADD CONSTRAINT recurring_buy_rules_request_uq UNIQUE (user_id, client_request_id);

ALTER TABLE ONLY trade.recurring_buy_slots
    ADD CONSTRAINT recurring_buy_slots_pkey PRIMARY KEY (rule_id, slot);

ALTER TABLE ONLY trade.recurring_buy_topups
    ADD CONSTRAINT recurring_buy_topups_pkey PRIMARY KEY (rule_id, client_id);

ALTER TABLE ONLY trade.risk_agreement_acceptances
    ADD CONSTRAINT risk_agreement_acceptances_pkey PRIMARY KEY (user_id, kind, version);

ALTER TABLE ONLY trade.risk_agreement_texts
    ADD CONSTRAINT risk_agreement_texts_pkey PRIMARY KEY (kind, version, region);

ALTER TABLE ONLY trade.risk_agreement_texts
    ADD CONSTRAINT risk_agreement_texts_text_id_key UNIQUE (text_id);

ALTER TABLE ONLY trade.risk_agreement_versions
    ADD CONSTRAINT risk_agreement_versions_pkey PRIMARY KEY (kind, version);

ALTER TABLE ONLY trade.scale_groups
    ADD CONSTRAINT scale_groups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.scale_groups
    ADD CONSTRAINT scale_groups_user_client_uq UNIQUE (user_id, client_group_id);

ALTER TABLE ONLY trade.server_venue_agent_keys
    ADD CONSTRAINT server_venue_agent_keys_pkey PRIMARY KEY (user_id, venue_id, owner, kind, generation);

ALTER TABLE ONLY trade.signal_alert_results
    ADD CONSTRAINT signal_alert_results_pkey PRIMARY KEY (webhook_id, alert_id);

ALTER TABLE ONLY trade.signal_intents
    ADD CONSTRAINT signal_intents_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.signal_webhooks
    ADD CONSTRAINT signal_webhooks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.spot_candles
    ADD CONSTRAINT spot_candles_pkey PRIMARY KEY (market_id, timeframe, open_time_ms);

ALTER TABLE ONLY trade.statement_exports
    ADD CONSTRAINT statement_exports_key_uq UNIQUE (user_id, request_key);

ALTER TABLE ONLY trade.statement_exports
    ADD CONSTRAINT statement_exports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.tier_passes
    ADD CONSTRAINT tier_passes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_actions
    ADD CONSTRAINT user_venue_actions_pkey PRIMARY KEY (user_id, business_key);

ALTER TABLE ONLY trade.user_venue_agent_accounts
    ADD CONSTRAINT user_venue_agent_accounts_pkey PRIMARY KEY (user_id, account_id);

ALTER TABLE ONLY trade.user_venue_agent_connections
    ADD CONSTRAINT user_venue_agent_connections_pkey PRIMARY KEY (key_id, created_at);

ALTER TABLE ONLY trade.user_venue_agent_desk_audit
    ADD CONSTRAINT user_venue_agent_desk_audit_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_agent_moves
    ADD CONSTRAINT user_venue_agent_moves_pkey PRIMARY KEY (user_id, move_id);

ALTER TABLE ONLY trade.user_venue_agent_order_calls
    ADD CONSTRAINT user_venue_agent_order_calls_pkey PRIMARY KEY (request_id);

ALTER TABLE ONLY trade.user_venue_algo_orders
    ADD CONSTRAINT user_venue_algo_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_auto_top_up_adds
    ADD CONSTRAINT user_venue_auto_top_up_adds_pkey PRIMARY KEY (setting_id, sequence);

ALTER TABLE ONLY trade.user_venue_auto_top_up_permissions
    ADD CONSTRAINT user_venue_auto_top_up_permissions_pkey PRIMARY KEY (user_id, venue_id, owner);

ALTER TABLE ONLY trade.user_venue_auto_top_ups
    ADD CONSTRAINT user_venue_auto_top_ups_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_balance_watch_accounts
    ADD CONSTRAINT user_venue_balance_watch_accounts_pkey PRIMARY KEY (venue_id, owner, sub_account);

ALTER TABLE ONLY trade.user_venue_balance_watch_seen
    ADD CONSTRAINT user_venue_balance_watch_seen_pkey PRIMARY KEY (venue_id, owner, sub_account, record_id);

ALTER TABLE ONLY trade.user_venue_balance_watch_totals
    ADD CONSTRAINT user_venue_balance_watch_totals_pkey PRIMARY KEY (venue_id, owner, sub_account, asset);

ALTER TABLE ONLY trade.user_venue_cool_down_warnings
    ADD CONSTRAINT user_venue_cool_down_warnings_pkey PRIMARY KEY (user_id, venue_id, owner, venue_client_order_id);

ALTER TABLE ONLY trade.user_venue_cool_downs
    ADD CONSTRAINT user_venue_cool_downs_pkey PRIMARY KEY (user_id, venue_id, owner);

ALTER TABLE ONLY trade.user_venue_daily_loss_limits
    ADD CONSTRAINT user_venue_daily_loss_limits_pkey PRIMARY KEY (user_id, venue_id, owner);

ALTER TABLE ONLY trade.user_venue_daily_loss_warnings
    ADD CONSTRAINT user_venue_daily_loss_warnings_pkey PRIMARY KEY (user_id, venue_id, owner, venue_client_order_id);

ALTER TABLE ONLY trade.user_venue_engine_protections
    ADD CONSTRAINT user_venue_engine_protections_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_entry_exits
    ADD CONSTRAINT user_venue_entry_exits_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_journal_replays
    ADD CONSTRAINT user_venue_journal_replays_pkey PRIMARY KEY (venue_id, owner, sub_account, trade_id);

ALTER TABLE ONLY trade.user_venue_journal_trades
    ADD CONSTRAINT user_venue_journal_trades_pkey PRIMARY KEY (venue_id, owner, sub_account, trade_id);

ALTER TABLE ONLY trade.user_venue_margin_use_marks
    ADD CONSTRAINT user_venue_margin_use_marks_pkey PRIMARY KEY (user_id, venue_id, owner, sub_account, level);

ALTER TABLE ONLY trade.user_venue_own_agent_allowances
    ADD CONSTRAINT user_venue_own_agent_allowances_pkey PRIMARY KEY (user_id, allowance_id);

ALTER TABLE ONLY trade.user_venue_own_agent_draws
    ADD CONSTRAINT user_venue_own_agent_draws_pkey PRIMARY KEY (user_id, order_id);

ALTER TABLE ONLY trade.user_venue_own_agent_events
    ADD CONSTRAINT user_venue_own_agent_events_pkey PRIMARY KEY (user_id, event_key);

ALTER TABLE ONLY trade.user_venue_own_agent_plans
    ADD CONSTRAINT user_venue_own_agent_plans_pkey PRIMARY KEY (user_id, agent_id);

ALTER TABLE ONLY trade.user_venue_own_agent_rebalances
    ADD CONSTRAINT user_venue_own_agent_rebalances_pkey PRIMARY KEY (user_id, proposal_id);

ALTER TABLE ONLY trade.user_venue_profit_lock_offers
    ADD CONSTRAINT user_venue_profit_lock_offers_pkey PRIMARY KEY (offer_key);

ALTER TABLE ONLY trade.user_venue_profit_locks
    ADD CONSTRAINT user_venue_profit_locks_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_risk_alert_settings
    ADD CONSTRAINT user_venue_risk_alert_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_risk_alerts
    ADD CONSTRAINT user_venue_risk_alerts_pkey PRIMARY KEY (setting_id, sequence);

ALTER TABLE ONLY trade.user_venue_spot_conditionals
    ADD CONSTRAINT user_venue_spot_conditionals_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.user_venue_trade_limits
    ADD CONSTRAINT user_venue_trade_limits_pkey PRIMARY KEY (user_id, venue_id, owner);

ALTER TABLE ONLY trade.venue_adl_acks
    ADD CONSTRAINT venue_adl_acks_pkey PRIMARY KEY (user_id, venue_id);

ALTER TABLE ONLY trade.venue_builder_fee_runs
    ADD CONSTRAINT venue_builder_fee_runs_pkey PRIMARY KEY (venue_id);

ALTER TABLE ONLY trade.venue_builder_fees
    ADD CONSTRAINT venue_builder_fees_pkey PRIMARY KEY (venue_id, venue_account, fill_id);

ALTER TABLE ONLY trade.venue_convert_quotes
    ADD CONSTRAINT venue_convert_quotes_pkey PRIMARY KEY (user_id, quote_id);

ALTER TABLE ONLY trade.venue_delisting_notices
    ADD CONSTRAINT venue_delisting_notices_approval_uq UNIQUE (approval_id);

ALTER TABLE ONLY trade.venue_delisting_notices
    ADD CONSTRAINT venue_delisting_notices_pkey PRIMARY KEY (notice_key);

ALTER TABLE ONLY trade.venue_grid_bots
    ADD CONSTRAINT venue_grid_bots_pkey PRIMARY KEY (bot_id);

ALTER TABLE ONLY trade.venue_grid_bots
    ADD CONSTRAINT venue_grid_bots_request_uq UNIQUE (user_id, client_request_id);

ALTER TABLE ONLY trade.venue_grid_orders
    ADD CONSTRAINT venue_grid_orders_pair_uq UNIQUE (bot_id, level_index, side, cycle);

ALTER TABLE ONLY trade.venue_grid_orders
    ADD CONSTRAINT venue_grid_orders_pkey PRIMARY KEY (order_key);

ALTER TABLE ONLY trade.venue_listings
    ADD CONSTRAINT venue_listings_approval_uq UNIQUE (approval_id);

ALTER TABLE ONLY trade.venue_listings
    ADD CONSTRAINT venue_listings_pkey PRIMARY KEY (venue_id, symbol, version);

ALTER TABLE ONLY trade.venue_margin_samples
    ADD CONSTRAINT venue_margin_samples_pkey PRIMARY KEY (venue_id, owner, sub_account, as_of);

ALTER TABLE ONLY trade.venue_routed_limits
    ADD CONSTRAINT venue_routed_limits_approval_uq UNIQUE (approval_id);

ALTER TABLE ONLY trade.venue_routed_limits
    ADD CONSTRAINT venue_routed_limits_pkey PRIMARY KEY (venue_id, symbol, version);

ALTER TABLE ONLY trade.venue_sell_quotes
    ADD CONSTRAINT venue_sell_quotes_pkey PRIMARY KEY (quote_id);

ALTER TABLE ONLY trade.venue_statement_exports
    ADD CONSTRAINT venue_statement_exports_key_uq UNIQUE (user_id, request_key);

ALTER TABLE ONLY trade.venue_statement_exports
    ADD CONSTRAINT venue_statement_exports_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.vip_application_events
    ADD CONSTRAINT vip_application_events_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.vip_applications
    ADD CONSTRAINT vip_applications_pkey PRIMARY KEY (id);

ALTER TABLE ONLY trade.vip_trials
    ADD CONSTRAINT vip_trials_pkey PRIMARY KEY (id);

CREATE INDEX account_control_history_target ON trade.account_control_history USING btree (target_user_id, occurred_at DESC, audit_id);

CREATE INDEX adl_action_disclosures_bankrupt_idx ON trade.adl_action_disclosures USING btree (bankrupt_position_id);

CREATE INDEX adl_action_disclosures_user_idx ON trade.adl_action_disclosures USING btree (candidate_user_id, at DESC);

CREATE INDEX adl_disclosure_acks_version_idx ON trade.adl_disclosure_acks USING btree (version);

CREATE INDEX algo_parents_active_idx ON trade.algo_parents USING btree (status) WHERE (status = 'active'::trade.algo_status);

CREATE INDEX algo_parents_user_status_idx ON trade.algo_parents USING btree (user_id, status);

CREATE UNIQUE INDEX builder_mode_alerts_open_uq ON trade.builder_mode_alerts USING btree (venue_id, builder) WHERE (cleared_at IS NULL);

CREATE INDEX builder_mode_alerts_opened_idx ON trade.builder_mode_alerts USING btree (opened_at DESC, id DESC);

CREATE INDEX builder_recovery_records_builder_idx ON trade.builder_recovery_records USING btree (builder, id DESC);

CREATE UNIQUE INDEX builder_recovery_records_request_key_uq ON trade.builder_recovery_records USING btree (request_key);

CREATE INDEX cancel_all_after_deadline_idx ON trade.cancel_all_after USING btree (deadline_at);

CREATE INDEX chart_feed_controls_at_idx ON trade.chart_feed_controls USING btree (at, id);

CREATE INDEX convert_limits_live_idx ON trade.convert_limits USING btree (status) WHERE (status = ANY (ARRAY['placing'::text, 'waiting'::text, 'triggered'::text, 'cancelling'::text]));

CREATE INDEX convert_limits_user_idx ON trade.convert_limits USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX convert_quotes_user_client_idx ON trade.convert_quotes USING btree (user_id, client_convert_id) WHERE (client_convert_id IS NOT NULL);

CREATE INDEX convert_quotes_user_life_idx ON trade.convert_quotes USING btree (user_id, lifecycle);

CREATE UNIQUE INDEX copy_bots_pause_requests_approval_idx ON trade.copy_bots_pause_requests USING btree (approval_id);

CREATE INDEX copy_bots_pause_requests_waiting_idx ON trade.copy_bots_pause_requests USING btree (created_at, id) WHERE (status = 'awaiting_second'::text);

CREATE UNIQUE INDEX copy_bots_pauses_active_idx ON trade.copy_bots_pauses USING btree (scope_kind, scope_value) WHERE (resumed_at IS NULL);

CREATE UNIQUE INDEX copy_bots_pauses_pause_request_idx ON trade.copy_bots_pauses USING btree (pause_request_id);

CREATE UNIQUE INDEX copy_bots_pauses_resume_request_idx ON trade.copy_bots_pauses USING btree (resume_request_id) WHERE (resume_request_id IS NOT NULL);

CREATE INDEX copy_close_orders_follow_idx ON trade.copy_close_orders USING btree (follow_id);

CREATE INDEX copy_follow_reserves_held_idx ON trade.copy_follow_reserves USING btree (follower_id, asset) WHERE (released_at IS NULL);

CREATE INDEX copy_follows_follower_idx ON trade.copy_follows USING btree (follower_id);

CREATE INDEX copy_follows_follower_leader_idx ON trade.copy_follows USING btree (follower_id, leader_id);

CREATE UNIQUE INDEX copy_follows_follower_leader_live_idx ON trade.copy_follows USING btree (follower_id, leader_id) WHERE (relationship_state = ANY (ARRAY['ACTIVE'::text, 'PAUSED'::text]));

CREATE UNIQUE INDEX copy_lead_applications_approval_idx ON trade.copy_lead_applications USING btree (approval_id) WHERE (approval_id IS NOT NULL);

CREATE UNIQUE INDEX copy_lead_applications_open_idx ON trade.copy_lead_applications USING btree (user_id) WHERE (status = ANY (ARRAY['pending'::text, 'awaiting_second'::text]));

CREATE INDEX copy_lead_applications_queue_idx ON trade.copy_lead_applications USING btree (created_at, id) WHERE (status = ANY (ARRAY['pending'::text, 'awaiting_second'::text]));

CREATE INDEX copy_lead_applications_user_idx ON trade.copy_lead_applications USING btree (user_id, created_at DESC);

CREATE INDEX copy_lead_criteria_order_idx ON trade.copy_lead_criteria USING btree (created_at DESC, id DESC);

CREATE UNIQUE INDEX copy_lead_criteria_request_idx ON trade.copy_lead_criteria USING btree (client_request_id);

CREATE INDEX copy_lead_orders_leader_idx ON trade.copy_lead_orders USING btree (leader_user_id, created_at DESC);

CREATE UNIQUE INDEX copy_leader_events_capacity_full_once_idx ON trade.copy_leader_events USING btree (leader_ref) WHERE (kind = 'capacity_full'::text);

CREATE INDEX copy_leader_events_leader_idx ON trade.copy_leader_events USING btree (leader_ref, occurred_at DESC, event_id DESC);

CREATE INDEX copy_leader_listings_listed_order_idx ON trade.copy_leader_listings USING btree (listed_at, leader_ref) WHERE (state = 'listed'::text);

CREATE INDEX copy_leader_listings_mode_order_idx ON trade.copy_leader_listings USING btree (market_mode, listed_at, leader_ref) WHERE (state = 'listed'::text);

CREATE UNIQUE INDEX copy_mirror_events_fill_uidx ON trade.copy_mirror_events USING btree (follow_id, leader_fill_id, kind, follower_fill_id) WHERE (kind = ANY (ARRAY['partial'::text, 'filled'::text]));

CREATE INDEX copy_mirror_events_follow_time_idx ON trade.copy_mirror_events USING btree (follow_id, occurred_at, seq);

CREATE UNIQUE INDEX copy_mirror_events_step_uidx ON trade.copy_mirror_events USING btree (follow_id, leader_fill_id, kind) WHERE (kind = ANY (ARRAY['intent'::text, 'planned'::text, 'placed'::text, 'rejected'::text, 'skipped'::text, 'divergence'::text]));

CREATE INDEX copy_mirrored_fills_follower_idx ON trade.copy_mirrored_fills USING btree (follower_id);

CREATE INDEX copy_mirrored_fills_leader_idx ON trade.copy_mirrored_fills USING btree (leader_id);

CREATE INDEX copy_placed_mirrors_follow_idx ON trade.copy_placed_mirrors USING btree (follow_id);

CREATE UNIQUE INDEX copy_settled_fee_shares_fill_uidx ON trade.copy_settled_fee_shares USING btree (fill_id);

CREATE INDEX copy_settled_fee_shares_follower_idx ON trade.copy_settled_fee_shares USING btree (follower_id);

CREATE INDEX copy_settled_fee_shares_leader_idx ON trade.copy_settled_fee_shares USING btree (leader_id);

CREATE INDEX copy_settled_fee_shares_venue_idx ON trade.copy_settled_fee_shares USING btree (venue_id, asset_id, filled_at) WHERE (venue_id IS NOT NULL);

CREATE INDEX copy_venue_follows_account_idx ON trade.copy_venue_follows USING btree (follower_id, account_id);

CREATE INDEX derivatives_eligibility_assessments_latest_idx ON trade.derivatives_eligibility_assessments USING btree (user_id, rule_version, assessed_at DESC);

CREATE INDEX fee_schedule_versions_effective_idx ON trade.fee_schedule_versions USING btree (effective_at DESC, version DESC);

CREATE INDEX fee_tier_snapshots_instant_idx ON trade.fee_tier_snapshots USING btree (instant);

CREATE INDEX fee_tier_snapshots_user_instant_idx ON trade.fee_tier_snapshots USING btree (user_id, instant DESC);

CREATE INDEX feed_events_symbol_id_idx ON trade.feed_events USING btree (symbol, id DESC);

CREATE UNIQUE INDEX fills_market_sequence_role_idx ON trade.fills USING btree (market_id, sequence, liquidity);

CREATE INDEX fills_market_ts_idx ON trade.fills USING btree (market_id, ts);

CREATE INDEX fills_order_idx ON trade.fills USING btree (order_id);

CREATE INDEX fills_unbooked_idx ON trade.fills USING btree (created_at) WHERE (booked_at IS NULL);

CREATE INDEX fills_user_ts_idx ON trade.fills USING btree (user_id, ts);

CREATE INDEX funding_period_membership_market_idx ON trade.funding_period_membership USING btree (market_id);

CREATE INDEX funding_period_skips_market_idx ON trade.funding_period_skips USING btree (market_id, recorded_at DESC);

CREATE INDEX funding_period_skips_period_idx ON trade.funding_period_skips USING btree (period_id);

CREATE INDEX funding_periods_market_idx ON trade.funding_periods USING btree (market_id);

CREATE INDEX funding_rate_periods_market_idx ON trade.funding_rate_periods USING btree (market_id, computed_at DESC);

CREATE INDEX funding_shortfalls_market_idx ON trade.funding_shortfalls USING btree (market_id, recorded_at DESC);

CREATE UNIQUE INDEX futures_adl_pairs_bankrupt_planned_idx ON trade.futures_adl_pairs USING btree (bankrupt_position_id) WHERE (state = 'planned'::text);

CREATE INDEX futures_adl_pairs_candidate_idx ON trade.futures_adl_pairs USING btree (candidate_position_id);

CREATE UNIQUE INDEX futures_adl_pairs_candidate_planned_idx ON trade.futures_adl_pairs USING btree (candidate_position_id) WHERE (state = 'planned'::text);

CREATE UNIQUE INDEX futures_adl_pairs_ordinal_idx ON trade.futures_adl_pairs USING btree (bankrupt_position_id, ordinal);

CREATE INDEX futures_conditional_orders_armed_idx ON trade.futures_conditional_orders USING btree (status, market_id) WHERE (status = 'armed'::text);

CREATE INDEX futures_conditional_orders_position_idx ON trade.futures_conditional_orders USING btree (position_id) WHERE (attachment IS NOT NULL);

CREATE INDEX futures_entry_protection_live_idx ON trade.futures_entry_protection USING btree (created_at) WHERE (status = ANY (ARRAY['waiting'::text, 'armed'::text]));

CREATE INDEX futures_entry_protection_user_idx ON trade.futures_entry_protection USING btree (user_id, created_at DESC);

CREATE INDEX futures_fill_waits_open_idx ON trade.futures_fill_waits USING btree (retried_at NULLS FIRST, created_at, engine_sequence) WHERE (settled_at IS NULL);

CREATE INDEX futures_mark_samples_market_observed_idx ON trade.futures_mark_samples USING btree (market_id, observed_at DESC);

CREATE INDEX futures_order_fills_market_sequence_idx ON trade.futures_order_fills USING btree (market_id, engine_sequence DESC);

CREATE INDEX futures_order_fills_order_pending_idx ON trade.futures_order_fills USING btree (order_id) WHERE (state = 'pending'::text);

CREATE INDEX futures_order_fills_position_applied_idx ON trade.futures_order_fills USING btree (position_id) WHERE (state = 'applied'::text);

CREATE INDEX futures_order_fills_position_pending_idx ON trade.futures_order_fills USING btree (position_id) WHERE (state = 'pending'::text);

CREATE UNIQUE INDEX futures_orders_liquidation_rung_uniq ON trade.futures_orders USING btree (liquidation_rung_id) WHERE (liquidation_rung_id IS NOT NULL);

CREATE INDEX futures_orders_market_status_idx ON trade.futures_orders USING btree (market_id, status);

CREATE INDEX futures_orders_position_idx ON trade.futures_orders USING btree (position_id) WHERE reduce_only;

CREATE INDEX futures_orders_user_created_idx ON trade.futures_orders USING btree (user_id, created_at DESC, id DESC);

CREATE INDEX futures_orders_user_label_idx ON trade.futures_orders USING btree (user_id, order_label) WHERE (order_label IS NOT NULL);

CREATE INDEX futures_payouts_pending_idx ON trade.futures_payouts USING btree (created_at) WHERE (state = 'pending'::text);

CREATE INDEX futures_payouts_user_idx ON trade.futures_payouts USING btree (user_id, created_at DESC);

CREATE INDEX futures_price_band_changes_market_at ON trade.futures_price_band_changes USING btree (market_id, changed_at DESC);

CREATE UNIQUE INDEX futures_reverse_requests_position_live_uq ON trade.futures_reverse_requests USING btree (user_id, position_id) WHERE (status = ANY (ARRAY['closing'::text, 'opening'::text]));

CREATE INDEX futures_reverse_requests_working_idx ON trade.futures_reverse_requests USING btree (updated_at) WHERE (status = ANY (ARRAY['closing'::text, 'opening'::text]));

CREATE INDEX futures_risk_stops_armed_idx ON trade.futures_risk_stops USING btree (status) WHERE (status = ANY (ARRAY['armed'::text, 'fired'::text]));

CREATE INDEX grid_bot_orders_open_idx ON trade.grid_bot_orders USING btree (bot_id) WHERE (status = 'open'::text);

CREATE INDEX grid_bot_reserves_held_idx ON trade.grid_bot_reserves USING btree (user_id, asset) WHERE (released_at IS NULL);

CREATE INDEX grid_bot_top_ups_bot_idx ON trade.grid_bot_top_ups USING btree (bot_id, applied_at);

CREATE INDEX grid_bot_withdrawals_day_idx ON trade.grid_bot_withdrawals USING btree (user_id, asset, applied_at);

CREATE INDEX grid_bots_live_idx ON trade.grid_bots USING btree (status) WHERE (status = ANY (ARRAY['running'::text, 'paused_range'::text]));

CREATE INDEX grid_bots_user_idx ON trade.grid_bots USING btree (user_id, created_at DESC);

CREATE INDEX history_book_snapshots_market_captured_idx ON trade.history_book_snapshots USING btree (market_id, captured_at);

CREATE INDEX history_corrections_dataset_idx ON trade.history_corrections USING btree (dataset_id, created_at);

CREATE INDEX history_datasets_symbol_kind_day_idx ON trade.history_datasets USING btree (symbol, kind, day DESC);

CREATE INDEX history_venue_book_snapshots_market_captured_idx ON trade.history_venue_book_snapshots USING btree (venue_id, symbol, captured_at);

CREATE INDEX history_venue_prints_market_traded_idx ON trade.history_venue_prints USING btree (venue_id, symbol, traded_at);

CREATE UNIQUE INDEX liquidation_rungs_one_live_idx ON trade.liquidation_rungs USING btree (position_id) WHERE (state = ANY (ARRAY['planned'::text, 'posted'::text]));

CREATE INDEX liquidation_rungs_position_idx ON trade.liquidation_rungs USING btree (position_id, created_at);

CREATE INDEX liquidation_rungs_unannounced_idx ON trade.liquidation_rungs USING btree (created_at) WHERE ((kind = 'closing'::text) AND (state = 'applied'::text) AND (announced_at IS NULL));

CREATE INDEX maker_clawbacks_created_idx ON trade.maker_clawbacks USING btree (created_at DESC);

CREATE UNIQUE INDEX maker_clawbacks_finding_key ON trade.maker_clawbacks USING btree (period, account_id, finding_ref);

CREATE UNIQUE INDEX market_lifecycle_evidence_genesis_unique ON trade.market_lifecycle_evidence USING btree (market_id) WHERE ((evidence_kind = 'AUTHORITY_DOSSIER'::text) AND (causal_predecessor_id IS NULL));

CREATE INDEX market_lifecycle_evidence_market_idx ON trade.market_lifecycle_evidence USING btree (market_id, observed_at);

CREATE UNIQUE INDEX market_lifecycle_evidence_predecessor_unique ON trade.market_lifecycle_evidence USING btree (market_id, causal_predecessor_id) WHERE ((evidence_kind = 'AUTHORITY_DOSSIER'::text) AND (causal_predecessor_id IS NOT NULL));

CREATE INDEX market_lifecycle_evidence_publication_idx ON trade.market_lifecycle_evidence USING btree (market_id, evidence_kind, observed_at DESC);

CREATE UNIQUE INDEX market_lifecycle_evidence_reconciliation_idx ON trade.market_lifecycle_evidence USING btree (reconciliation_key) WHERE (reconciliation_key IS NOT NULL);

CREATE INDEX market_status_transitions_market_idx ON trade.market_status_transitions USING btree (market_id, occurred_at, id);

CREATE INDEX markets_asset_class_idx ON trade.markets USING btree (asset_class);

CREATE INDEX markets_pair_idx ON trade.markets USING btree (base_asset, quote_asset);

CREATE INDEX markets_status_idx ON trade.markets USING btree (status);

CREATE UNIQUE INDEX markets_symbol_idx ON trade.markets USING btree (symbol);

CREATE INDEX operator_audit_account_idx ON trade.operator_audit USING btree (account_id, occurred_at DESC, id DESC) WHERE (account_id IS NOT NULL);

CREATE INDEX operator_audit_feed_idx ON trade.operator_audit USING btree (occurred_at, id);

CREATE INDEX order_events_parent_at_idx ON trade.order_events USING btree (parent_id, at, id);

CREATE UNIQUE INDEX order_events_transition_uq ON trade.order_events USING btree (order_id, kind, code);

CREATE INDEX order_replace_requests_original_idx ON trade.order_replace_requests USING btree (original_order_id);

CREATE UNIQUE INDEX orders_client_id_idx ON trade.orders USING btree (user_id, market_id, client_order_id);

CREATE INDEX orders_closed_hold_unchecked_idx ON trade.orders USING btree (updated_at) WHERE ((hold_checked_at IS NULL) AND (status = ANY (ARRAY['filled'::trade.order_status, 'cancelled'::trade.order_status, 'expired'::trade.order_status, 'rejected'::trade.order_status])));

CREATE INDEX orders_created_idx ON trade.orders USING btree (created_at);

CREATE INDEX orders_hold_stranded_idx ON trade.orders USING btree (id) WHERE ((hold_stranded_at IS NOT NULL) AND (hold_checked_at IS NULL));

CREATE INDEX orders_market_status_idx ON trade.orders USING btree (market_id, status);

CREATE INDEX orders_replacement_of_idx ON trade.orders USING btree (replacement_of);

CREATE INDEX orders_seeded_idx ON trade.orders USING btree (seeded) WHERE (seeded = true);

CREATE INDEX orders_user_status_idx ON trade.orders USING btree (user_id, status);

CREATE UNIQUE INDEX otc_desk_quotes_one_accept_per_rfq_ux ON trade.otc_desk_quotes USING btree (rfq_id) WHERE ((rfq_id IS NOT NULL) AND (lifecycle = ANY (ARRAY['bound'::trade.otc_quote_lifecycle, 'settled'::trade.otc_quote_lifecycle])));

CREATE INDEX otc_desk_quotes_rfq_idx ON trade.otc_desk_quotes USING btree (rfq_id) WHERE (rfq_id IS NOT NULL);

CREATE INDEX otc_desk_quotes_user_life_idx ON trade.otc_desk_quotes USING btree (user_id, lifecycle);

CREATE UNIQUE INDEX own_funds_sweeps_open_uq ON trade.own_funds_sweeps USING btree (venue_id) WHERE (state = ANY (ARRAY['sent'::text, 'held'::text]));

CREATE UNIQUE INDEX own_funds_sweeps_seq_uq ON trade.own_funds_sweeps USING btree (venue_id, seq);

CREATE INDEX paper_option_orders_user_idx ON trade.paper_option_orders USING btree (user_id, market_id);

CREATE INDEX position_funding_applied_period_idx ON trade.position_funding_applied USING btree (period_id);

CREATE UNIQUE INDEX position_margin_adjustments_one_pending_idx ON trade.position_margin_adjustments USING btree (position_id) WHERE (status = 'pending'::text);

CREATE INDEX position_margin_adjustments_pending_idx ON trade.position_margin_adjustments USING btree (created_at, position_id) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX position_margin_adjustments_position_sequence_idx ON trade.position_margin_adjustments USING btree (position_id, sequence);

CREATE UNIQUE INDEX position_margin_calls_open_uidx ON trade.position_margin_calls USING btree (position_id) WHERE (cleared_at IS NULL);

CREATE UNIQUE INDEX position_margin_calls_seq_uidx ON trade.position_margin_calls USING btree (position_id, sequence);

CREATE INDEX position_margin_calls_user_open_idx ON trade.position_margin_calls USING btree (user_id) WHERE (cleared_at IS NULL);

CREATE INDEX positions_market_idx ON trade.positions USING btree (market_id);

CREATE UNIQUE INDEX positions_open_unique_idx ON trade.positions USING btree (user_id, market_id, side, margin_mode) WHERE (status = 'open'::trade.position_status);

COMMENT ON INDEX trade.positions_open_unique_idx IS 'One position in status ''open'' per (user_id, market_id, side, margin_mode). The predicate deliberately EXCLUDES ''closing'': a frozen exit exists only because our mark feed went dark, and ADR 2026-08-07 (futures exit when the feed is dark) rules that the platform''s outage is not the trader''s risk — so a trader may open a fresh position on a market while an older one drains. Safe because margin is isolated per position, and the liquidation and funding loaders both filter status = ''open''. Do not widen this predicate without re-reading that ADR and migration 0016; src/futures/closing-position-uniqueness.test.ts pins it.';

CREATE INDEX positions_user_client_open_idx ON trade.positions USING btree (user_id, client_open_id) WHERE (client_open_id IS NOT NULL);

CREATE INDEX positions_user_status_idx ON trade.positions USING btree (user_id, status);

CREATE UNIQUE INDEX quant_live_halts_active_uq ON trade.quant_live_halts USING btree (user_id, strategy_id) WHERE (restored_at IS NULL);

CREATE UNIQUE INDEX quant_live_run_orders_key_uq ON trade.quant_live_run_orders USING btree (user_id, action_key);

CREATE INDEX quant_live_runs_active_ix ON trade.quant_live_runs USING btree (state) WHERE (state = ANY (ARRAY['running'::text, 'unknown'::text]));

CREATE UNIQUE INDEX quant_live_runs_agent_uq ON trade.quant_live_runs USING btree (agent_address);

CREATE INDEX recurring_buy_orders_rule_idx ON trade.recurring_buy_orders USING btree (rule_id, placed_at);

CREATE INDEX recurring_buy_rules_live_idx ON trade.recurring_buy_rules USING btree (status) WHERE (status = ANY (ARRAY['active'::text, 'suspended_insufficient_funds'::text]));

CREATE INDEX recurring_buy_rules_user_idx ON trade.recurring_buy_rules USING btree (user_id, created_at DESC);

CREATE INDEX risk_agreement_acceptances_feed_idx ON trade.risk_agreement_acceptances USING btree (accepted_at, user_id, kind, version);

CREATE INDEX scale_groups_user_created_idx ON trade.scale_groups USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX server_venue_agent_keys_active_uq ON trade.server_venue_agent_keys USING btree (user_id, venue_id, owner, kind) WHERE (status = 'active'::text);

CREATE UNIQUE INDEX server_venue_agent_keys_renewal_uq ON trade.server_venue_agent_keys USING btree (user_id, venue_id, owner, kind) WHERE (status = 'pending_renewal'::text);

CREATE INDEX server_venue_agent_keys_user_idx ON trade.server_venue_agent_keys USING btree (user_id, kind);

CREATE UNIQUE INDEX signal_intents_key_idx ON trade.signal_intents USING btree (intent_key);

CREATE INDEX signal_intents_webhook_idx ON trade.signal_intents USING btree (webhook_id, created_at);

CREATE UNIQUE INDEX signal_webhooks_request_idx ON trade.signal_webhooks USING btree (user_id, client_request_id);

CREATE INDEX signal_webhooks_user_idx ON trade.signal_webhooks USING btree (user_id, created_at DESC);

CREATE INDEX spot_candles_market_tf_time_idx ON trade.spot_candles USING btree (market_id, timeframe, open_time_ms DESC);

CREATE INDEX statement_exports_user_created_idx ON trade.statement_exports USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX tier_passes_key_idx ON trade.tier_passes USING btree (pass_key);

CREATE INDEX tier_passes_open_idx ON trade.tier_passes USING btree (ends_at) WHERE (ended_at IS NULL);

CREATE INDEX tier_passes_user_idx ON trade.tier_passes USING btree (user_id, starts_at DESC);

CREATE INDEX trade_affiliate_accruals_owed_idx ON trade.affiliate_accruals USING btree (last_attempt_at NULLS FIRST, created_at) WHERE (accrued_at IS NULL);

CREATE INDEX user_venue_actions_client_order ON trade.user_venue_actions USING btree (venue_id, ((prepared ->> 'venueClientOrderId'::text))) WHERE (kind = 'place_order'::text);

CREATE INDEX user_venue_actions_orders_idx ON trade.user_venue_actions USING btree (user_id, created_at, business_key) WHERE ((kind = 'place_order'::text) AND (signature IS NOT NULL));

CREATE UNIQUE INDEX user_venue_agent_accounts_agent_uq ON trade.user_venue_agent_accounts USING btree (agent_address);

CREATE INDEX user_venue_agent_connections_account_idx ON trade.user_venue_agent_connections USING btree (user_id, account_id);

CREATE UNIQUE INDEX user_venue_agent_connections_active_uq ON trade.user_venue_agent_connections USING btree (key_id) WHERE (ended_at IS NULL);

CREATE INDEX user_venue_agent_desk_audit_at_idx ON trade.user_venue_agent_desk_audit USING btree (at DESC, id);

CREATE UNIQUE INDEX user_venue_agent_desk_audit_quarantine_uq ON trade.user_venue_agent_desk_audit USING btree (key_id) WHERE (action = 'quarantine'::text);

CREATE INDEX user_venue_agent_moves_account_idx ON trade.user_venue_agent_moves USING btree (user_id, account_id);

CREATE INDEX user_venue_agent_order_calls_key_idx ON trade.user_venue_agent_order_calls USING btree (user_id, key_id, called_at DESC);

CREATE UNIQUE INDEX user_venue_algo_orders_client_uq ON trade.user_venue_algo_orders USING btree (user_id, owner, client_key);

CREATE INDEX user_venue_algo_orders_live_idx ON trade.user_venue_algo_orders USING btree (status) WHERE (status = ANY (ARRAY['active'::text, 'sending'::text, 'cancelling'::text]));

CREATE UNIQUE INDEX user_venue_auto_top_up_adds_key_uq ON trade.user_venue_auto_top_up_adds USING btree (user_id, change_key);

CREATE INDEX user_venue_auto_top_up_adds_permission_idx ON trade.user_venue_auto_top_up_adds USING btree (user_id, venue_id, owner, agent_address);

CREATE INDEX user_venue_auto_top_ups_enabled_idx ON trade.user_venue_auto_top_ups USING btree (enabled) WHERE enabled;

CREATE UNIQUE INDEX user_venue_auto_top_ups_position_uq ON trade.user_venue_auto_top_ups USING btree (user_id, venue_id, owner, symbol);

CREATE UNIQUE INDEX user_venue_engine_protections_client_uq ON trade.user_venue_engine_protections USING btree (user_id, client_key);

CREATE INDEX user_venue_engine_protections_live_idx ON trade.user_venue_engine_protections USING btree (status) WHERE (status = ANY (ARRAY['armed'::text, 'firing'::text]));

CREATE UNIQUE INDEX user_venue_entry_exits_client_uq ON trade.user_venue_entry_exits USING btree (user_id, client_key);

CREATE INDEX user_venue_entry_exits_waiting_idx ON trade.user_venue_entry_exits USING btree (created_at) WHERE (status = 'waiting'::text);

CREATE INDEX user_venue_journal_trades_closed_idx ON trade.user_venue_journal_trades USING btree (venue_id, owner, sub_account, closed_at DESC);

CREATE INDEX user_venue_margin_use_marks_past_idx ON trade.user_venue_margin_use_marks USING btree (user_id) WHERE (NOT armed);

CREATE UNIQUE INDEX user_venue_own_agent_allowances_agent_uq ON trade.user_venue_own_agent_allowances USING btree (agent_address);

CREATE UNIQUE INDEX user_venue_own_agent_allowances_live_uq ON trade.user_venue_own_agent_allowances USING btree (user_id, agent_id) WHERE (status = ANY (ARRAY['signing'::text, 'active'::text]));

CREATE INDEX user_venue_own_agent_draws_allowance_idx ON trade.user_venue_own_agent_draws USING btree (user_id, allowance_id);

CREATE INDEX user_venue_own_agent_events_agent_idx ON trade.user_venue_own_agent_events USING btree (user_id, agent_id, at DESC);

CREATE INDEX user_venue_own_agent_plans_due_idx ON trade.user_venue_own_agent_plans USING btree (next_at) WHERE (status = 'running'::text);

CREATE INDEX user_venue_own_agent_rebalances_agent_idx ON trade.user_venue_own_agent_rebalances USING btree (user_id, agent_id);

CREATE INDEX user_venue_profit_lock_offers_unpublished_idx ON trade.user_venue_profit_lock_offers USING btree (created_at) WHERE (published_at IS NULL);

CREATE UNIQUE INDEX user_venue_profit_lock_offers_week_uq ON trade.user_venue_profit_lock_offers USING btree (lock_id, week_from);

CREATE UNIQUE INDEX user_venue_profit_locks_account_uq ON trade.user_venue_profit_locks USING btree (user_id, venue_id, owner);

CREATE INDEX user_venue_risk_alert_settings_enabled_idx ON trade.user_venue_risk_alert_settings USING btree (enabled) WHERE enabled;

CREATE UNIQUE INDEX user_venue_risk_alert_settings_position_uq ON trade.user_venue_risk_alert_settings USING btree (user_id, venue_id, owner, symbol);

CREATE UNIQUE INDEX user_venue_risk_alerts_key_uq ON trade.user_venue_risk_alerts USING btree (alert_key);

CREATE INDEX user_venue_risk_alerts_owner_idx ON trade.user_venue_risk_alerts USING btree (user_id, venue_id, owner, created_at);

CREATE INDEX user_venue_risk_alerts_unpublished_idx ON trade.user_venue_risk_alerts USING btree (created_at) WHERE (published_at IS NULL);

CREATE UNIQUE INDEX user_venue_spot_conditionals_client_uq ON trade.user_venue_spot_conditionals USING btree (user_id, owner, client_key);

CREATE INDEX user_venue_spot_conditionals_live_idx ON trade.user_venue_spot_conditionals USING btree (status) WHERE (status = ANY (ARRAY['entry'::text, 'placing'::text, 'open'::text, 'armed'::text, 'firing'::text, 'cancelling'::text]));

CREATE INDEX venue_builder_fees_account_idx ON trade.venue_builder_fees USING btree (venue_id, owner, filled_at);

CREATE INDEX venue_builder_fees_period_idx ON trade.venue_builder_fees USING btree (venue_id, filled_at);

CREATE INDEX venue_delisting_notices_pending_idx ON trade.venue_delisting_notices USING btree (scheduled_at) WHERE (published_at IS NULL);

CREATE INDEX venue_grid_bots_live_idx ON trade.venue_grid_bots USING btree (status) WHERE (status = ANY (ARRAY['initializing'::text, 'running'::text, 'paused_range'::text]));

CREATE INDEX venue_grid_bots_user_idx ON trade.venue_grid_bots USING btree (user_id, created_at DESC);

CREATE INDEX venue_grid_orders_bot_idx ON trade.venue_grid_orders USING btree (bot_id, placed_at);

CREATE INDEX venue_sell_quotes_created_idx ON trade.venue_sell_quotes USING btree (created_at DESC, quote_id DESC);

CREATE INDEX venue_statement_exports_user_created_idx ON trade.venue_statement_exports USING btree (user_id, created_at DESC);

CREATE INDEX vip_application_events_application_idx ON trade.vip_application_events USING btree (application_id, id);

CREATE UNIQUE INDEX vip_application_events_approval_idx ON trade.vip_application_events USING btree (approval_id) WHERE (approval_id IS NOT NULL);

CREATE UNIQUE INDEX vip_applications_one_pending_idx ON trade.vip_applications USING btree (user_id) WHERE (status = 'pending'::text);

CREATE UNIQUE INDEX vip_applications_request_key_idx ON trade.vip_applications USING btree (request_key);

CREATE INDEX vip_applications_user_idx ON trade.vip_applications USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX vip_trials_application_idx ON trade.vip_trials USING btree (application_id);

CREATE UNIQUE INDEX vip_trials_key_idx ON trade.vip_trials USING btree (trial_key);

CREATE INDEX vip_trials_user_idx ON trade.vip_trials USING btree (user_id, ends_at DESC);

CREATE TRIGGER account_control_history_immutable BEFORE DELETE OR UPDATE ON trade.account_control_history FOR EACH ROW EXECUTE FUNCTION trade.account_control_immutable();

CREATE TRIGGER account_control_requests_immutable BEFORE DELETE OR UPDATE ON trade.account_control_requests FOR EACH ROW EXECUTE FUNCTION trade.account_control_immutable();

CREATE TRIGGER chart_data_class_append_only BEFORE DELETE OR UPDATE ON trade.chart_data_class FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER chart_feed_controls_append_only BEFORE DELETE OR UPDATE ON trade.chart_feed_controls FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER chart_owner_values_append_only BEFORE DELETE OR UPDATE ON trade.chart_owner_values FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER copy_bots_pauses_close_only_trg BEFORE DELETE OR UPDATE ON trade.copy_bots_pauses FOR EACH ROW EXECUTE FUNCTION trade.copy_bots_pauses_close_only();

CREATE TRIGGER copy_disclosure_acceptances_append_only BEFORE DELETE OR UPDATE ON trade.copy_disclosure_acceptances FOR EACH ROW EXECUTE FUNCTION trade.copy_disclosure_append_only();

CREATE TRIGGER copy_lead_applications_forward_trg BEFORE UPDATE ON trade.copy_lead_applications FOR EACH ROW EXECUTE FUNCTION trade.copy_lead_applications_forward();

CREATE TRIGGER copy_lead_criteria_append_only BEFORE DELETE OR UPDATE ON trade.copy_lead_criteria FOR EACH ROW EXECUTE FUNCTION trade.copy_leader_append_only();

CREATE TRIGGER copy_leader_events_append_only BEFORE DELETE OR UPDATE ON trade.copy_leader_events FOR EACH ROW EXECUTE FUNCTION trade.copy_leader_append_only();

CREATE TRIGGER copy_leader_listing_audit_append_only BEFORE DELETE OR UPDATE ON trade.copy_leader_listing_audit FOR EACH ROW EXECUTE FUNCTION trade.copy_leader_append_only();

CREATE TRIGGER copy_leader_ops_requests_append_only BEFORE DELETE OR UPDATE ON trade.copy_leader_ops_requests FOR EACH ROW EXECUTE FUNCTION trade.copy_leader_append_only();

CREATE TRIGGER copy_mirror_events_append_only BEFORE DELETE OR UPDATE ON trade.copy_mirror_events FOR EACH ROW EXECUTE FUNCTION trade.copy_mirror_events_append_only();

CREATE TRIGGER copy_venue_follows_fixed_trg BEFORE DELETE OR UPDATE ON trade.copy_venue_follows FOR EACH ROW EXECUTE FUNCTION trade.copy_venue_follows_fixed();

CREATE TRIGGER derivatives_eligibility_assessments_append_only BEFORE DELETE OR UPDATE ON trade.derivatives_eligibility_assessments FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER derivatives_eligibility_rules_append_only BEFORE DELETE OR UPDATE ON trade.derivatives_eligibility_rules FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER fee_schedule_versions_append_only BEFORE DELETE OR UPDATE ON trade.fee_schedule_versions FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER funding_index_sources_append_only BEFORE DELETE OR UPDATE ON trade.funding_index_sources FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER funding_params_append_only BEFORE DELETE OR UPDATE ON trade.funding_params FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER funding_rate_periods_closed BEFORE DELETE OR UPDATE ON trade.funding_rate_periods FOR EACH ROW EXECUTE FUNCTION trade.funding_rate_period_closed();

CREATE TRIGGER futures_expiry_schedule_append_only BEFORE DELETE OR UPDATE ON trade.futures_expiry_schedule FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER futures_protection_on_close AFTER UPDATE OF status ON trade.positions FOR EACH ROW WHEN (((new.status = 'closed'::trade.position_status) AND (old.status IS DISTINCT FROM 'closed'::trade.position_status))) EXECUTE FUNCTION trade.futures_cancel_protection_on_close();

CREATE TRIGGER market_status_transitions_append_only BEFORE DELETE OR UPDATE ON trade.market_status_transitions FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER operation_intent_immutable BEFORE DELETE OR UPDATE ON trade.operation_intents FOR EACH ROW EXECUTE FUNCTION trade.operation_intent_immutable();

CREATE TRIGGER operator_audit_append_only BEFORE DELETE OR UPDATE ON trade.operator_audit FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER operator_export_jobs_append_only BEFORE DELETE OR UPDATE ON trade.operator_export_jobs FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER operator_mm_seed_append_only BEFORE DELETE OR UPDATE ON trade.operator_mm_seed FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER operator_premarket_params_append_only BEFORE DELETE OR UPDATE ON trade.operator_premarket_params FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER operator_reconcile_sweeps_append_only BEFORE DELETE OR UPDATE ON trade.operator_reconcile_sweeps FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER operator_requests_append_only BEFORE DELETE OR UPDATE ON trade.operator_requests FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER operator_risk_limits_append_only BEFORE DELETE OR UPDATE ON trade.operator_risk_limits FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER order_events_immutable BEFORE DELETE OR UPDATE ON trade.order_events FOR EACH ROW EXECUTE FUNCTION trade.order_events_immutable();

CREATE TRIGGER order_events_no_truncate BEFORE TRUNCATE ON trade.order_events FOR EACH STATEMENT EXECUTE FUNCTION trade.order_events_no_truncate();

CREATE TRIGGER risk_agreement_acceptances_append_only BEFORE DELETE OR UPDATE ON trade.risk_agreement_acceptances FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER risk_agreement_texts_append_only BEFORE DELETE OR UPDATE ON trade.risk_agreement_texts FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER risk_agreement_versions_append_only BEFORE DELETE OR UPDATE ON trade.risk_agreement_versions FOR EACH ROW EXECUTE FUNCTION trade.operator_append_only();

CREATE TRIGGER tier_passes_end_once_trg BEFORE DELETE OR UPDATE ON trade.tier_passes FOR EACH ROW EXECUTE FUNCTION trade.tier_passes_end_once();

CREATE TRIGGER user_venue_actions_write_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_actions FOR EACH ROW EXECUTE FUNCTION trade.user_venue_actions_write_once();

CREATE TRIGGER user_venue_agent_connections_end_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_agent_connections FOR EACH ROW EXECUTE FUNCTION trade.user_venue_agent_connections_end_once();

CREATE TRIGGER user_venue_agent_desk_audit_append_only_trg BEFORE DELETE OR UPDATE ON trade.user_venue_agent_desk_audit FOR EACH ROW EXECUTE FUNCTION trade.user_venue_agent_desk_audit_append_only();

CREATE TRIGGER user_venue_agent_moves_settle_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_agent_moves FOR EACH ROW EXECUTE FUNCTION trade.user_venue_agent_moves_settle_once();

CREATE TRIGGER user_venue_agent_order_calls_append_only_trg BEFORE DELETE OR UPDATE ON trade.user_venue_agent_order_calls FOR EACH ROW EXECUTE FUNCTION trade.user_venue_agent_order_calls_append_only();

CREATE TRIGGER user_venue_algo_orders_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_algo_orders FOR EACH ROW EXECUTE FUNCTION trade.user_venue_algo_orders_once();

CREATE TRIGGER user_venue_auto_top_up_adds_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_auto_top_up_adds FOR EACH ROW EXECUTE FUNCTION trade.user_venue_auto_top_up_adds_once();

CREATE TRIGGER user_venue_engine_protections_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_engine_protections FOR EACH ROW EXECUTE FUNCTION trade.user_venue_engine_protections_once();

CREATE TRIGGER user_venue_own_agent_draws_settle_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_own_agent_draws FOR EACH ROW EXECUTE FUNCTION trade.user_venue_own_agent_draws_settle_once();

CREATE TRIGGER user_venue_own_agent_rebalances_decide_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_own_agent_rebalances FOR EACH ROW EXECUTE FUNCTION trade.user_venue_own_agent_rebalances_decide_once();

CREATE TRIGGER user_venue_risk_alerts_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_risk_alerts FOR EACH ROW EXECUTE FUNCTION trade.user_venue_risk_alerts_once();

CREATE TRIGGER user_venue_spot_conditionals_once_trg BEFORE DELETE OR UPDATE ON trade.user_venue_spot_conditionals FOR EACH ROW EXECUTE FUNCTION trade.user_venue_spot_conditionals_once();

CREATE TRIGGER venue_delisting_notices_publish_once_trg BEFORE DELETE OR UPDATE ON trade.venue_delisting_notices FOR EACH ROW EXECUTE FUNCTION trade.venue_delisting_notices_publish_once();

CREATE TRIGGER venue_listings_append_only_trg BEFORE DELETE OR UPDATE ON trade.venue_listings FOR EACH ROW EXECUTE FUNCTION trade.venue_listing_versions_append_only();

CREATE TRIGGER venue_routed_limits_append_only_trg BEFORE DELETE OR UPDATE ON trade.venue_routed_limits FOR EACH ROW EXECUTE FUNCTION trade.venue_listing_versions_append_only();

CREATE TRIGGER vip_application_events_append_only_trg BEFORE DELETE OR UPDATE ON trade.vip_application_events FOR EACH ROW EXECUTE FUNCTION trade.vip_application_events_append_only();

CREATE TRIGGER vip_applications_status_forward_trg BEFORE UPDATE ON trade.vip_applications FOR EACH ROW EXECUTE FUNCTION trade.vip_applications_status_forward();

CREATE TRIGGER vip_applications_status_only_trg BEFORE DELETE OR UPDATE ON trade.vip_applications FOR EACH ROW EXECUTE FUNCTION trade.vip_applications_status_only();

CREATE TRIGGER vip_trials_append_only_trg BEFORE DELETE OR UPDATE ON trade.vip_trials FOR EACH ROW EXECUTE FUNCTION trade.vip_trials_append_only();

ALTER TABLE ONLY trade.affiliate_accruals
    ADD CONSTRAINT affiliate_accruals_fill_id_fkey FOREIGN KEY (fill_id) REFERENCES trade.fills(id);

ALTER TABLE ONLY trade.algo_parents
    ADD CONSTRAINT algo_parents_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.copy_bots_pauses
    ADD CONSTRAINT copy_bots_pauses_pause_request_id_fkey FOREIGN KEY (pause_request_id) REFERENCES trade.copy_bots_pause_requests(id);

ALTER TABLE ONLY trade.copy_bots_pauses
    ADD CONSTRAINT copy_bots_pauses_resume_request_id_fkey FOREIGN KEY (resume_request_id) REFERENCES trade.copy_bots_pause_requests(id);

ALTER TABLE ONLY trade.copy_venue_follows
    ADD CONSTRAINT copy_venue_follows_follower_id_account_id_fkey FOREIGN KEY (follower_id, account_id) REFERENCES trade.user_venue_agent_accounts(user_id, account_id);

ALTER TABLE ONLY trade.derivatives_eligibility_assessments
    ADD CONSTRAINT derivatives_eligibility_assessments_rule_version_fkey FOREIGN KEY (rule_version) REFERENCES trade.derivatives_eligibility_rules(version);

ALTER TABLE ONLY trade.fills
    ADD CONSTRAINT fills_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.fills
    ADD CONSTRAINT fills_order_id_fkey FOREIGN KEY (order_id) REFERENCES trade.orders(id);

ALTER TABLE ONLY trade.futures_conditional_orders
    ADD CONSTRAINT futures_conditional_orders_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.futures_conditional_orders
    ADD CONSTRAINT futures_conditional_orders_position_id_fkey FOREIGN KEY (position_id) REFERENCES trade.positions(id);

ALTER TABLE ONLY trade.futures_entry_protection
    ADD CONSTRAINT futures_entry_protection_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.futures_fill_waits
    ADD CONSTRAINT futures_fill_waits_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.futures_mark_samples
    ADD CONSTRAINT futures_mark_samples_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id) ON DELETE CASCADE;

ALTER TABLE ONLY trade.futures_order_fills
    ADD CONSTRAINT futures_order_fills_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.futures_order_fills
    ADD CONSTRAINT futures_order_fills_order_id_fkey FOREIGN KEY (order_id) REFERENCES trade.futures_orders(id);

ALTER TABLE ONLY trade.futures_orders
    ADD CONSTRAINT futures_orders_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.futures_reverse_requests
    ADD CONSTRAINT futures_reverse_requests_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.futures_risk_stops
    ADD CONSTRAINT futures_risk_stops_position_id_fkey FOREIGN KEY (position_id) REFERENCES trade.positions(id);

ALTER TABLE ONLY trade.grid_bot_orders
    ADD CONSTRAINT grid_bot_orders_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES trade.grid_bots(bot_id);

ALTER TABLE ONLY trade.grid_bot_reserves
    ADD CONSTRAINT grid_bot_reserves_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES trade.grid_bots(bot_id);

ALTER TABLE ONLY trade.grid_bot_top_ups
    ADD CONSTRAINT grid_bot_top_ups_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES trade.grid_bots(bot_id);

ALTER TABLE ONLY trade.grid_bot_withdrawals
    ADD CONSTRAINT grid_bot_withdrawals_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES trade.grid_bots(bot_id);

ALTER TABLE ONLY trade.history_book_snapshots
    ADD CONSTRAINT history_book_snapshots_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id) ON DELETE CASCADE;

ALTER TABLE ONLY trade.history_corrections
    ADD CONSTRAINT history_corrections_dataset_id_fkey FOREIGN KEY (dataset_id) REFERENCES trade.history_datasets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY trade.history_corrections
    ADD CONSTRAINT history_corrections_superseding_dataset_id_fkey FOREIGN KEY (superseding_dataset_id) REFERENCES trade.history_datasets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY trade.history_datasets
    ADD CONSTRAINT history_datasets_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id) ON DELETE CASCADE;

ALTER TABLE ONLY trade.launch_liquidity_plans
    ADD CONSTRAINT launch_liquidity_plans_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.maker_clawbacks
    ADD CONSTRAINT maker_clawbacks_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.maker_programme_members
    ADD CONSTRAINT maker_programme_members_terms_version_fkey FOREIGN KEY (terms_version) REFERENCES trade.maker_programme_terms(version);

ALTER TABLE ONLY trade.market_lifecycle_evidence
    ADD CONSTRAINT market_lifecycle_evidence_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.operator_sweep_sightings
    ADD CONSTRAINT operator_sweep_sightings_order_id_fkey FOREIGN KEY (order_id) REFERENCES trade.orders(id);

ALTER TABLE ONLY trade.order_iceberg_display
    ADD CONSTRAINT order_iceberg_display_order_id_fkey FOREIGN KEY (order_id) REFERENCES trade.orders(id);

ALTER TABLE ONLY trade.orders
    ADD CONSTRAINT orders_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.paper_option_orders
    ADD CONSTRAINT paper_option_orders_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.paper_option_orders
    ADD CONSTRAINT paper_option_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES trade.orders(id);

ALTER TABLE ONLY trade.paper_option_positions
    ADD CONSTRAINT paper_option_positions_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.position_closed_at_backfill
    ADD CONSTRAINT position_closed_at_backfill_position_id_fkey FOREIGN KEY (position_id) REFERENCES trade.positions(id) ON DELETE CASCADE;

ALTER TABLE ONLY trade.position_funding_applied
    ADD CONSTRAINT position_funding_applied_position_id_fkey FOREIGN KEY (position_id) REFERENCES trade.positions(id) ON DELETE CASCADE;

ALTER TABLE ONLY trade.position_margin_adjustments
    ADD CONSTRAINT position_margin_adjustments_position_id_fkey FOREIGN KEY (position_id) REFERENCES trade.positions(id) ON DELETE CASCADE;

ALTER TABLE ONLY trade.positions
    ADD CONSTRAINT positions_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.quant_live_halts
    ADD CONSTRAINT quant_live_halts_halt_request_id_fkey FOREIGN KEY (halt_request_id) REFERENCES trade.quant_live_halt_requests(id);

ALTER TABLE ONLY trade.quant_live_halts
    ADD CONSTRAINT quant_live_halts_restore_request_id_fkey FOREIGN KEY (restore_request_id) REFERENCES trade.quant_live_halt_requests(id);

ALTER TABLE ONLY trade.quant_live_run_events
    ADD CONSTRAINT quant_live_run_events_user_id_run_id_fkey FOREIGN KEY (user_id, run_id) REFERENCES trade.quant_live_runs(user_id, run_id);

ALTER TABLE ONLY trade.quant_live_run_orders
    ADD CONSTRAINT quant_live_run_orders_user_id_run_id_fkey FOREIGN KEY (user_id, run_id) REFERENCES trade.quant_live_runs(user_id, run_id);

ALTER TABLE ONLY trade.recurring_buy_orders
    ADD CONSTRAINT recurring_buy_orders_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES trade.recurring_buy_rules(rule_id);

ALTER TABLE ONLY trade.recurring_buy_slots
    ADD CONSTRAINT recurring_buy_slots_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES trade.recurring_buy_rules(rule_id);

ALTER TABLE ONLY trade.recurring_buy_topups
    ADD CONSTRAINT recurring_buy_topups_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES trade.recurring_buy_rules(rule_id);

ALTER TABLE ONLY trade.risk_agreement_acceptances
    ADD CONSTRAINT risk_agreement_acceptances_kind_version_fkey FOREIGN KEY (kind, version) REFERENCES trade.risk_agreement_versions(kind, version);

ALTER TABLE ONLY trade.risk_agreement_acceptances
    ADD CONSTRAINT risk_agreement_acceptances_text_id_fkey FOREIGN KEY (text_id) REFERENCES trade.risk_agreement_texts(text_id);

ALTER TABLE ONLY trade.risk_agreement_texts
    ADD CONSTRAINT risk_agreement_texts_kind_version_fkey FOREIGN KEY (kind, version) REFERENCES trade.risk_agreement_versions(kind, version);

ALTER TABLE ONLY trade.scale_groups
    ADD CONSTRAINT scale_groups_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.signal_alert_results
    ADD CONSTRAINT signal_alert_results_webhook_id_fkey FOREIGN KEY (webhook_id) REFERENCES trade.signal_webhooks(id);

ALTER TABLE ONLY trade.signal_intents
    ADD CONSTRAINT signal_intents_webhook_id_fkey FOREIGN KEY (webhook_id) REFERENCES trade.signal_webhooks(id);

ALTER TABLE ONLY trade.spot_candles
    ADD CONSTRAINT spot_candles_market_id_fkey FOREIGN KEY (market_id) REFERENCES trade.markets(id);

ALTER TABLE ONLY trade.user_venue_agent_connections
    ADD CONSTRAINT user_venue_agent_connections_user_id_account_id_fkey FOREIGN KEY (user_id, account_id) REFERENCES trade.user_venue_agent_accounts(user_id, account_id);

ALTER TABLE ONLY trade.user_venue_agent_moves
    ADD CONSTRAINT user_venue_agent_moves_user_id_account_id_fkey FOREIGN KEY (user_id, account_id) REFERENCES trade.user_venue_agent_accounts(user_id, account_id);

ALTER TABLE ONLY trade.user_venue_auto_top_up_adds
    ADD CONSTRAINT user_venue_auto_top_up_adds_setting_id_fkey FOREIGN KEY (setting_id) REFERENCES trade.user_venue_auto_top_ups(id);

ALTER TABLE ONLY trade.user_venue_balance_watch_seen
    ADD CONSTRAINT user_venue_balance_watch_seen_venue_id_owner_sub_account_fkey FOREIGN KEY (venue_id, owner, sub_account) REFERENCES trade.user_venue_balance_watch_accounts(venue_id, owner, sub_account);

ALTER TABLE ONLY trade.user_venue_balance_watch_totals
    ADD CONSTRAINT user_venue_balance_watch_totals_venue_id_owner_sub_account_fkey FOREIGN KEY (venue_id, owner, sub_account) REFERENCES trade.user_venue_balance_watch_accounts(venue_id, owner, sub_account);

ALTER TABLE ONLY trade.user_venue_own_agent_draws
    ADD CONSTRAINT user_venue_own_agent_draws_user_id_allowance_id_fkey FOREIGN KEY (user_id, allowance_id) REFERENCES trade.user_venue_own_agent_allowances(user_id, allowance_id);

ALTER TABLE ONLY trade.user_venue_own_agent_rebalances
    ADD CONSTRAINT user_venue_own_agent_rebalances_user_id_allowance_id_fkey FOREIGN KEY (user_id, allowance_id) REFERENCES trade.user_venue_own_agent_allowances(user_id, allowance_id);

ALTER TABLE ONLY trade.user_venue_profit_lock_offers
    ADD CONSTRAINT user_venue_profit_lock_offers_lock_id_fkey FOREIGN KEY (lock_id) REFERENCES trade.user_venue_profit_locks(id);

ALTER TABLE ONLY trade.user_venue_risk_alerts
    ADD CONSTRAINT user_venue_risk_alerts_setting_id_fkey FOREIGN KEY (setting_id) REFERENCES trade.user_venue_risk_alert_settings(id);

ALTER TABLE ONLY trade.venue_delisting_notices
    ADD CONSTRAINT venue_delisting_notices_approval_id_fkey FOREIGN KEY (approval_id) REFERENCES trade.venue_listings(approval_id);

ALTER TABLE ONLY trade.venue_grid_orders
    ADD CONSTRAINT venue_grid_orders_bot_id_fkey FOREIGN KEY (bot_id) REFERENCES trade.venue_grid_bots(bot_id);

ALTER TABLE ONLY trade.vip_application_events
    ADD CONSTRAINT vip_application_events_application_id_fkey FOREIGN KEY (application_id) REFERENCES trade.vip_applications(id);

ALTER TABLE ONLY trade.vip_trials
    ADD CONSTRAINT vip_trials_application_id_fkey FOREIGN KEY (application_id) REFERENCES trade.vip_applications(id);
