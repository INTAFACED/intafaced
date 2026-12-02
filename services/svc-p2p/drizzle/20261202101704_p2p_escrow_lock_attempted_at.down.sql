-- intafaced:destructive — drops escrow_lock_attempted_at and restores the pre-#12415 lock-attempt trigger.
-- Safe to re-run after an older reversal removed escrow_lock_attempts or escrow_kind.
DO $outer$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'p2p' AND table_name = 'p2p_trades' AND column_name = 'escrow_lock_attempts')
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'p2p' AND table_name = 'p2p_trades' AND column_name = 'escrow_kind') THEN
    EXECUTE $ddl$
CREATE OR REPLACE FUNCTION "p2p"."p2p_trades_lock_attempts_monotonic"() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW."escrow_lock_attempts" := 0;
    RETURN NEW;
  END IF;
  IF NEW."escrow_lock_attempts" IS DISTINCT FROM OLD."escrow_lock_attempts" THEN
    IF OLD."escrow_lock_attempts" IS NULL OR NEW."escrow_lock_attempts" IS NULL
       OR NEW."escrow_lock_attempts" <> OLD."escrow_lock_attempts" + 1
       OR OLD."status" <> 'created' OR NEW."status" <> 'created' THEN
      RAISE EXCEPTION 'p2p: escrow lock attempt history cannot reset, decrease, jump or fabricate unknown history'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF OLD."resolution" IS NULL AND NEW."resolution" = 'voided'
     AND OLD."escrow_lock_attempts" IS DISTINCT FROM 1::bigint
     AND NOT (OLD."escrow_kind" = 'contract' AND OLD."escrow_lock_attempts" = 0::bigint) THEN
    RAISE EXCEPTION 'p2p: unresolved escrow lock attempts cannot be voided'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $fn$;
$ddl$;
  END IF;
END;
$outer$;

ALTER TABLE "p2p"."p2p_trades" DROP CONSTRAINT IF EXISTS "p2p_trades_contract_no_ledger_attempt_at_ck";
ALTER TABLE "p2p"."p2p_trades" DROP COLUMN IF EXISTS "escrow_lock_attempted_at";
