-- Durable deposit address assignment journal for live EVM acceptance addresses.
-- Reversal: 20261203055152_pay_crypto_deposit_addresses.down.sql
--
-- New acceptance address assignments are journalled with their original
-- (chain_id, payment_id, asset_id, address, derivation_index, derivation_path)
-- identity so restarts, collision resolution, and multi-replica concurrency
-- preserve the exact address handed to the payer.
--
-- Older process-only collision walks are NOT backfilled or guessed from a hash.
-- Verified original assignments are imported explicitly (origin = 'imported');
-- unverifiable historical assignments remain unavailable (status = 'unavailable',
-- origin = 'unverifiable', NULL index/path) while reserving any recorded address
-- against collision with new payments.

CREATE TABLE IF NOT EXISTS "pay"."crypto_deposit_addresses" (
  "chain_id" integer NOT NULL,
  "payment_id" text NOT NULL,
  "asset_id" text NOT NULL,
  "address" text,
  "derivation_index" bigint,
  "derivation_path" text,
  "status" text NOT NULL,
  "origin" text NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("chain_id", "payment_id", "asset_id"),
  CONSTRAINT "crypto_deposit_addresses_chain_id_pos"
    CHECK ("chain_id" > 0),
  CONSTRAINT "crypto_deposit_addresses_payment_id_ck"
    CHECK (length(btrim("payment_id")) > 0),
  CONSTRAINT "crypto_deposit_addresses_asset_id_ck"
    CHECK (length(btrim("asset_id")) > 0),
  CONSTRAINT "crypto_deposit_addresses_status_ck"
    CHECK ("status" IN ('assigned', 'unavailable')),
  CONSTRAINT "crypto_deposit_addresses_origin_ck"
    CHECK ("origin" IN ('derived', 'imported', 'unverifiable')),
  CONSTRAINT "crypto_deposit_addresses_state_ck"
    CHECK (
      (
        "status" = 'assigned'
        AND "origin" IN ('derived', 'imported')
        AND "address" IS NOT NULL
        AND length(btrim("address")) > 0
        AND "derivation_index" IS NOT NULL
        AND "derivation_index" >= 0
        AND "derivation_path" IS NOT NULL
        AND length(btrim("derivation_path")) > 0
      )
      OR (
        "status" = 'unavailable'
        AND "origin" = 'unverifiable'
        AND "derivation_index" IS NULL
        AND "derivation_path" IS NULL
        AND ("address" IS NULL OR length(btrim("address")) > 0)
      )
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS "crypto_deposit_addresses_chain_address_uq"
  ON "pay"."crypto_deposit_addresses" ("chain_id", lower("address"))
  WHERE "address" IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "crypto_deposit_addresses_chain_path_uq"
  ON "pay"."crypto_deposit_addresses" ("chain_id", "derivation_path")
  WHERE "derivation_path" IS NOT NULL;

CREATE OR REPLACE FUNCTION "pay"."crypto_deposit_addresses_immutable"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses rows cannot be deleted'
      USING ERRCODE = '23001';
  END IF;

  IF NEW.chain_id IS DISTINCT FROM OLD.chain_id
     OR NEW.payment_id IS DISTINCT FROM OLD.payment_id
     OR NEW.asset_id IS DISTINCT FROM OLD.asset_id THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses key is immutable'
      USING ERRCODE = '23001';
  END IF;

  IF OLD.status = 'assigned' THEN
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.origin IS DISTINCT FROM OLD.origin
       OR NEW.address IS DISTINCT FROM OLD.address
       OR NEW.derivation_index IS DISTINCT FROM OLD.derivation_index
       OR NEW.derivation_path IS DISTINCT FROM OLD.derivation_path THEN
      RAISE EXCEPTION 'pay.crypto_deposit_addresses assigned identity is immutable'
        USING ERRCODE = '23001';
    END IF;
    RETURN NEW;
  END IF;

  -- OLD.status = 'unavailable': may only keep its recorded address (or fill from NULL)
  -- or upgrade to a verified imported assignment matching any recorded address.
  IF OLD.address IS NOT NULL AND (NEW.address IS NULL OR lower(NEW.address) <> lower(OLD.address)) THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses recorded address cannot be changed'
      USING ERRCODE = '23001';
  END IF;

  IF NEW.status = 'assigned' AND NEW.origin <> 'imported' THEN
    RAISE EXCEPTION 'pay.crypto_deposit_addresses unavailable row may only upgrade via verified import'
      USING ERRCODE = '23001';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "crypto_deposit_addresses_immutable_trg" ON "pay"."crypto_deposit_addresses";
CREATE TRIGGER "crypto_deposit_addresses_immutable_trg"
  BEFORE UPDATE OR DELETE ON "pay"."crypto_deposit_addresses"
  FOR EACH ROW
  EXECUTE FUNCTION "pay"."crypto_deposit_addresses_immutable"();
