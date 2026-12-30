-- A live run that trades on signals (src/quant/live-run/signal-runs.ts), and the limits it may never pass.
--
-- quant_signal_runs: what the person chose when they started it. baseline: what its account had made before the run began. wants_flat: it was
-- stopped and still has to close what is open.
-- quant_run_limits: rows are only added. The highest version whose time has come is the one that holds, so a lower limit counts at once and ends
-- a raise that still waits.
-- quant_run_signals: the first word about a candle counts.
-- quant_run_people: revision grows with every order let through for a person's account, whichever run it is for. An order is judged on figures
-- read at one revision and is let through only while that one still stands: so two orders never both use the last room.
CREATE TABLE trade.quant_signal_runs (
  user_id text NOT NULL,
  run_id uuid NOT NULL,
  symbol text NOT NULL,
  interval_ms bigint NOT NULL CHECK (interval_ms BETWEEN 60000 AND 604800000),
  order_value numeric(38,18) NOT NULL CHECK (order_value > 0),
  stop_percent numeric(38,18) NOT NULL CHECK (stop_percent > 0 AND stop_percent < 100),
  source text NOT NULL CHECK (source IN ('strategy', 'alert')),
  test_id text,
  baseline numeric(38,18),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  wants_flat boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, run_id)
);
CREATE INDEX quant_signal_runs_wants_flat ON trade.quant_signal_runs (created_at) WHERE wants_flat;

CREATE TABLE trade.quant_run_limits (
  user_id text NOT NULL,
  run_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  max_order numeric(38,18) NOT NULL CHECK (max_order > 0),
  max_open numeric(38,18) NOT NULL CHECK (max_open > 0),
  max_leverage numeric(38,18) NOT NULL CHECK (max_leverage > 0),
  daily_loss numeric(38,18) NOT NULL CHECK (daily_loss > 0),
  total_loss numeric(38,18) NOT NULL CHECK (total_loss > 0),
  orders_per_minute integer NOT NULL CHECK (orders_per_minute BETWEEN 1 AND 60),
  markets text[] NOT NULL,
  set_at timestamptz NOT NULL,
  effective_at timestamptz NOT NULL CHECK (effective_at >= set_at),
  PRIMARY KEY (user_id, run_id, version),
  FOREIGN KEY (user_id, run_id) REFERENCES trade.quant_signal_runs (user_id, run_id)
);

CREATE TABLE trade.quant_run_signals (
  user_id text NOT NULL,
  run_id uuid NOT NULL,
  candle timestamptz NOT NULL,
  target text NOT NULL CHECK (target IN ('long', 'short', 'flat')),
  received_at timestamptz NOT NULL,
  acted_at timestamptz,
  outcome text,
  PRIMARY KEY (user_id, run_id, candle),
  FOREIGN KEY (user_id, run_id) REFERENCES trade.quant_signal_runs (user_id, run_id),
  CHECK ((acted_at IS NULL) = (outcome IS NULL))
);

CREATE TABLE trade.quant_run_people (
  user_id text NOT NULL,
  venue_id text NOT NULL,
  owner text NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  revision bigint NOT NULL DEFAULT 0,
  reached_at timestamptz,
  PRIMARY KEY (user_id, venue_id, owner)
);

ALTER TABLE trade.quant_live_run_orders
  ADD COLUMN stop_price numeric(38,18) CHECK (stop_price > 0),
  ADD COLUMN loss_at_stop numeric(38,18) CHECK (loss_at_stop >= 0),
  ADD COLUMN settled_at timestamptz;
CREATE INDEX quant_live_run_orders_reserved ON trade.quant_live_run_orders (user_id, run_id) WHERE loss_at_stop IS NOT NULL AND settled_at IS NULL;

ALTER TABLE trade.quant_live_runs DROP CONSTRAINT quant_live_runs_reason_ck;
ALTER TABLE trade.quant_live_runs ADD CONSTRAINT quant_live_runs_reason_ck CHECK (end_reason IS NULL OR end_reason IN (
  'user_stop', 'liquidated', 'attempts_exhausted', 'account_frozen', 'daily_loss', 'total_loss', 'unprotected', 'strategy_failed', 'service_away'));
