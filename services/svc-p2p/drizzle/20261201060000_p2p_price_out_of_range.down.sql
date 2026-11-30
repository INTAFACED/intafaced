-- Reversal of 20261201060000_p2p_price_out_of_range.sql: the reason is again `method_removed` only.
--
-- NOT tagged `intafaced:destructive`: no table, column or row is dropped. An ad hidden for its price keeps its status
-- (paused) and loses only the reason, so it reads as paused by hand and its maker resumes it; nothing about money moves.
-- Safe to run again after an older reversal dropped the column: it then does nothing.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_schema = 'p2p' AND table_name = 'offers' AND column_name = 'pause_reason'
  ) THEN
    UPDATE "p2p"."offers" SET "pause_reason" = NULL WHERE "pause_reason" = 'price_out_of_range';
    ALTER TABLE "p2p"."offers" DROP CONSTRAINT IF EXISTS "offers_pause_reason_ck";
    ALTER TABLE "p2p"."offers" ADD CONSTRAINT "offers_pause_reason_ck"
      CHECK ("pause_reason" IS NULL OR ("pause_reason" = 'method_removed' AND "status" = 'paused'));
  END IF;
END $$;
