-- One row for each transaction that a main key signed and we handed in, for as long as it can still go in or was in lately. Neither the transaction nor its
-- signature is kept. `call` is a hash of the contract and of what is asked of it.
CREATE TABLE "protocol"."main_key_sends" (
  "chain_id" bigint NOT NULL,
  "signer" text NOT NULL CONSTRAINT "main_key_sends_signer_shape_ck" CHECK ("signer" ~ '^0x[0-9a-f]{40}$'),
  "hash" text NOT NULL CONSTRAINT "main_key_sends_hash_shape_ck" CHECK ("hash" ~ '^0x[0-9a-f]{64}$'),
  "nonce" bigint NOT NULL,
  "call" text NOT NULL CONSTRAINT "main_key_sends_call_shape_ck" CHECK ("call" ~ '^0x[0-9a-f]{64}$'),
  "max_fee_per_gas" numeric(78, 0) NOT NULL,
  "max_priority_fee_per_gas" numeric(78, 0) NOT NULL,
  -- It goes ahead of whatever else has its number.
  "urgent" boolean NOT NULL,
  -- The network wanted a higher fee before it takes the place of another one.
  "too_low" boolean NOT NULL DEFAULT false,
  "at" bigint GENERATED ALWAYS AS IDENTITY,
  "noted_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("chain_id", "signer", "hash")
);
CREATE INDEX "main_key_sends_number" ON "protocol"."main_key_sends" ("chain_id", "signer", "nonce");
