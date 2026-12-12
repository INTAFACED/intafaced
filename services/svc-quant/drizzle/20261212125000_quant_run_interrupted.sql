-- svc-quant · a run cut off by a stopped process is ended as 'interrupted' (#15349)
-- Reversal: the matching .down.sql
--
-- No money, no balance, no ledger post. An interrupted run frees its idempotency key as well as its place, because a
-- backtest's key is a hash of its inputs: keeping it would refuse that same backtest for good.

DROP INDEX IF EXISTS "quant"."runs_scope_key_idx";
CREATE UNIQUE INDEX "runs_scope_key_idx"
  ON "quant"."runs" ("scope_key", "idempotency_key")
  WHERE "outcome_code" IS DISTINCT FROM 'interrupted';

CREATE INDEX IF NOT EXISTS "runs_open_idx" ON "quant"."runs" ("user_id") WHERE "finished_at" IS NULL;
