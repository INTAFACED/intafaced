-- #12415: record when the last potentially in-flight ledger `escrowLock` attempt was claimed, so
-- once `POST_IN_FLIGHT_BOUND_SECONDS` (420 s) have passed and `p2p.escrow.lock:<tradeId>` reads
-- absent, a `created` trade whose seller is short of funds can be voided instead of staying
-- `created` forever. Existing rows retain NULL until an attempt stamps them; no backfill.
-- Reversal: 20261202101704_p2p_escrow_lock_attempted_at.down.sql
ALTER TABLE "p2p"."p2p_trades" ADD COLUMN IF NOT EXISTS "escrow_lock_attempted_at" timestamptz;

ALTER TABLE "p2p"."p2p_trades" DROP CONSTRAINT IF EXISTS "p2p_trades_contract_no_ledger_attempt_at_ck";
ALTER TABLE "p2p"."p2p_trades" ADD CONSTRAINT "p2p_trades_contract_no_ledger_attempt_at_ck"
  CHECK ("escrow_kind" = 'ledger' OR "escrow_lock_attempted_at" IS NULL);

CREATE OR REPLACE FUNCTION "p2p"."p2p_trades_lock_attempts_monotonic"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW."escrow_lock_attempts" := 0;
    NEW."escrow_lock_attempted_at" := NULL;
    RETURN NEW;
  END IF;
  IF NEW."escrow_lock_attempts" IS DISTINCT FROM OLD."escrow_lock_attempts" THEN
    IF OLD."escrow_lock_attempts" IS NULL OR NEW."escrow_lock_attempts" IS NULL
       OR NEW."escrow_lock_attempts" <> OLD."escrow_lock_attempts" + 1
       OR OLD."status" <> 'created' OR NEW."status" <> 'created' THEN
      RAISE EXCEPTION 'p2p: escrow lock attempt history cannot reset, decrease, jump or fabricate unknown history'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW."escrow_lock_attempted_at" := COALESCE(NEW."escrow_lock_attempted_at", now());
  END IF;
  IF OLD."escrow_lock_attempted_at" IS NOT NULL AND NEW."escrow_lock_attempted_at" IS NULL THEN
    RAISE EXCEPTION 'p2p: escrow lock attempt timestamp cannot be cleared'
      USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."resolution" IS NULL AND NEW."resolution" = 'voided'
     AND OLD."escrow_lock_attempts" IS DISTINCT FROM 1::bigint
     -- RC-p2p-02: a contract order never attempts a ledger lock (p2p_trades_contract_no_ledger_ck), so its void of an
     -- unfunded order needs none; it holds nothing in the ledger to strand.
     AND NOT (OLD."escrow_kind" = 'contract' AND OLD."escrow_lock_attempts" = 0::bigint)
     -- #12415: after POST_IN_FLIGHT_BOUND_SECONDS (420 s) since the last potentially in-flight attempt, an absent
     -- ledger key proves no earlier attempt can still book, so voiding is safe.
     AND NOT (
       OLD."escrow_kind" = 'ledger'
       AND (OLD."escrow_lock_attempts" > 1::bigint OR OLD."escrow_lock_attempts" IS NULL)
       AND OLD."escrow_lock_attempted_at" IS NOT NULL
       AND OLD."escrow_lock_attempted_at" <= now() - interval '420 seconds'
     ) THEN
    RAISE EXCEPTION 'p2p: unresolved escrow lock attempts cannot be voided'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
