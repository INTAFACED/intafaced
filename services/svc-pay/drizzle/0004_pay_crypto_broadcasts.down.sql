-- intafaced:destructive — outbound broadcast history cannot be reconstructed from balances once dropped.
LOCK TABLE "pay"."crypto_broadcasts" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "pay"."crypto_broadcasts") THEN
    RAISE EXCEPTION 'pay.crypto_broadcasts history prevents downgrade';
  END IF;
END $$;
DROP INDEX IF EXISTS "pay"."crypto_broadcasts_updated_idx";
DROP TABLE IF EXISTS "pay"."crypto_broadcasts";
