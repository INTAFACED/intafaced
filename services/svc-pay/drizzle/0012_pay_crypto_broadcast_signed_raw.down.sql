-- intafaced:destructive — signed outbound broadcast bytes cannot be reconstructed once dropped.
LOCK TABLE "pay"."crypto_broadcasts" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "pay"."crypto_broadcasts") THEN
    RAISE EXCEPTION 'pay.crypto_broadcasts signed_raw history prevents downgrade';
  END IF;
END $$;
ALTER TABLE "pay"."crypto_broadcasts"
  DROP COLUMN IF EXISTS "signed_raw";
