-- One row for each press that sends something from a made wallet. It is open, or handed in to our node (`hash`). Closed: there is none, and what comes for
-- it later is turned away. Neither the transaction itself nor its signature is kept. `call` is a hash of network, recipient, value and data.
CREATE TABLE "protocol"."wallet_sends" (
  "id" uuid PRIMARY KEY,
  "wallet" text NOT NULL CONSTRAINT "wallet_sends_wallet_shape_ck" CHECK ("wallet" ~ '^0x[0-9a-f]{40}$'),
  "chain_id" bigint NOT NULL,
  "nonce" bigint NOT NULL,
  "call" text NOT NULL CONSTRAINT "wallet_sends_call_shape_ck" CHECK ("call" ~ '^0x[0-9a-f]{64}$'),
  "opened_at" timestamp with time zone NOT NULL,
  "hash" text CONSTRAINT "wallet_sends_hash_shape_ck" CHECK ("hash" ~ '^0x[0-9a-f]{64}$'),
  "recipient" text CONSTRAINT "wallet_sends_recipient_shape_ck" CHECK ("recipient" ~ '^0x[0-9a-fA-F]{40}$'),
  "max_fee_per_gas" numeric(78, 0),
  "max_priority_fee_per_gas" numeric(78, 0),
  "handed_in_at" timestamp with time zone,
  "tries" integer NOT NULL DEFAULT 0,
  CONSTRAINT "wallet_sends_open_or_handed_in_ck"
    CHECK (num_nulls("hash", "recipient", "max_fee_per_gas", "max_priority_fee_per_gas", "handed_in_at") = CASE WHEN "tries" = 0 THEN 5 ELSE 0 END)
);
CREATE UNIQUE INDEX "wallet_sends_one_open_per_number" ON "protocol"."wallet_sends" ("wallet", "chain_id", "nonce") WHERE "hash" IS NULL;
CREATE UNIQUE INDEX "wallet_sends_hash" ON "protocol"."wallet_sends" ("wallet", "chain_id", "hash");
CREATE INDEX "wallet_sends_number" ON "protocol"."wallet_sends" ("wallet", "chain_id", "nonce");
