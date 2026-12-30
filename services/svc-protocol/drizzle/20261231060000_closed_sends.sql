-- What a person was told of as not sent: whatever was pressed before that and arrives later is turned away. `call` is a hash of network, recipient, value
-- and data, or empty for everything with that number. The next closing of a person has a higher `id`, because they are written one after another.
CREATE TABLE "protocol"."closed_sends" (
  "user_id" text NOT NULL,
  "chain_id" bigint NOT NULL,
  "nonce" bigint NOT NULL,
  "call" text NOT NULL CONSTRAINT "closed_sends_call_shape_ck" CHECK ("call" ~ '^(0x[0-9a-f]{64})?$'),
  "id" bigint GENERATED ALWAYS AS IDENTITY,
  "closed_at" timestamp with time zone NOT NULL,
  PRIMARY KEY ("user_id", "chain_id", "nonce", "call")
);
