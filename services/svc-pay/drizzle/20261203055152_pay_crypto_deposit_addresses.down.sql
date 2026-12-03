-- intafaced:destructive — deposit address assignment history cannot be reconstructed from hashes once dropped.
LOCK TABLE "pay"."crypto_deposit_addresses" IN ACCESS EXCLUSIVE MODE;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "pay"."crypto_deposit_addresses") THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses history prevents downgrade';
  END IF;
END $$;
DROP TRIGGER IF EXISTS "crypto_deposit_addresses_immutable_trg" ON "pay"."crypto_deposit_addresses";
DROP FUNCTION IF EXISTS "pay"."crypto_deposit_addresses_immutable"();
DROP INDEX IF EXISTS "pay"."crypto_deposit_addresses_chain_path_uq";
DROP INDEX IF EXISTS "pay"."crypto_deposit_addresses_chain_address_uq";
DROP TABLE IF EXISTS "pay"."crypto_deposit_addresses";
