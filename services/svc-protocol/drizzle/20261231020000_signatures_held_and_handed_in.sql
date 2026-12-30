-- A place in the month's paid signatures can be kept for a short while, and stays only once the signature was really made (`held_until` is null then).
ALTER TABLE "protocol"."paid_signatures" ADD COLUMN "held_until" timestamp with time zone;

-- What a person's made wallet handed in to our node, so that one without an answer is found again after a sign-out or on another device.
-- Neither the transaction itself nor its signature is kept. `call` is a hash of network, recipient, value and data.
CREATE TABLE "protocol"."handed_in_transactions" (
  "user_id" text NOT NULL,
  "chain_id" bigint NOT NULL,
  "hash" text NOT NULL CONSTRAINT "handed_in_transactions_hash_shape_ck" CHECK ("hash" ~ '^0x[0-9a-f]{64}$'),
  "nonce" bigint NOT NULL,
  "call" text NOT NULL CONSTRAINT "handed_in_transactions_call_shape_ck" CHECK ("call" ~ '^0x[0-9a-f]{64}$'),
  "recipient" text NOT NULL CONSTRAINT "handed_in_transactions_recipient_shape_ck" CHECK ("recipient" ~ '^0x[0-9a-fA-F]{40}$'),
  "max_fee_per_gas" numeric(78, 0) NOT NULL,
  "max_priority_fee_per_gas" numeric(78, 0) NOT NULL,
  "handed_in_at" timestamp with time zone NOT NULL,
  PRIMARY KEY ("user_id", "chain_id", "hash")
);
