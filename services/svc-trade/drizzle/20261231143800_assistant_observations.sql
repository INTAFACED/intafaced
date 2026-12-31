-- Position observations and the one stop notification have independent lifetimes.
ALTER TABLE trade.quant_signal_runs ADD COLUMN position_seen_at timestamptz, ADD COLUMN position_clear boolean NOT NULL DEFAULT false;
