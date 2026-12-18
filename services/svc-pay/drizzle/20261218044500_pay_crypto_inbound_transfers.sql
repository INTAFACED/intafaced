-- WHAT THE CHAIN HAS ALREADY PAID TO EACH DEPOSIT ADDRESS, KEPT ACROSS A RESTART (#16085).
--
-- svc-pay summed a crypto payment from transfers it held in memory, and after a restart re-read only the last 2,000
-- blocks, so an older part-payment was forgotten. `crypto_inbound_transfers` holds each final transfer once.
-- `crypto_deposit_scans` says which blocks have been read for an address, so a restart reads on from there.
-- Not a money book: these are facts copied from the chain. The ledger stays the only record of what is owed.
CREATE TABLE IF NOT EXISTS "pay"."crypto_inbound_transfers" (
  "chain_id" integer NOT NULL,
  "address" text NOT NULL,
  "tx_hash" text NOT NULL,
  "log_index" integer NOT NULL,
  "from_address" text NOT NULL,
  "asset_id" text NOT NULL,
  "amount" numeric(38, 18) NOT NULL,
  "block_number" bigint NOT NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "crypto_inbound_transfers_pkey" PRIMARY KEY ("chain_id", "address", "tx_hash", "log_index"),
  CONSTRAINT "crypto_inbound_transfers_lowercase_ck" CHECK ("address" = lower("address") AND "tx_hash" = lower("tx_hash")),
  CONSTRAINT "crypto_inbound_transfers_amount_ck" CHECK ("amount" > 0),
  CONSTRAINT "crypto_inbound_transfers_position_ck" CHECK ("block_number" >= 0 AND "log_index" >= 0)
);

CREATE TABLE IF NOT EXISTS "pay"."crypto_deposit_scans" (
  "chain_id" integer NOT NULL,
  "address" text NOT NULL,
  "scanned_from" bigint NOT NULL,
  "scanned_from_time" timestamptz NOT NULL,
  "scanned_to" bigint NOT NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "crypto_deposit_scans_pkey" PRIMARY KEY ("chain_id", "address"),
  CONSTRAINT "crypto_deposit_scans_lowercase_ck" CHECK ("address" = lower("address")),
  CONSTRAINT "crypto_deposit_scans_range_ck" CHECK ("scanned_from" >= 0 AND "scanned_to" >= "scanned_from")
);
