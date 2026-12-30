-- How long the permission of a run lasts, and which one it is by now: the exchange lets it end after 90 days, and its person can give the next one.
-- permission_told: the last thing said to them about that one (src/quant/live-run/run-permission.ts).
ALTER TABLE trade.quant_live_runs ADD COLUMN IF NOT EXISTS permission_until timestamptz;
ALTER TABLE trade.quant_live_runs ADD COLUMN IF NOT EXISTS permission_no integer NOT NULL DEFAULT 0;
ALTER TABLE trade.quant_signal_runs ADD COLUMN IF NOT EXISTS permission_told text;
UPDATE trade.quant_live_runs SET permission_until = created_at + interval '90 days' WHERE started_at IS NOT NULL AND permission_until IS NULL;
