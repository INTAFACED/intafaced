-- Since when a person has shown that a key is theirs. A protected account of a key they showed long enough ago is their own place, and what they send
-- there is no payment. When the ones before this were shown nobody wrote down, so their time begins now.
CREATE TABLE "protocol"."shown_keys" (
  "user_id" uuid NOT NULL,
  "chain_id" bigint NOT NULL,
  "key" text NOT NULL CONSTRAINT "shown_keys_key_shape_ck" CHECK ("key" ~ '^0x[0-9a-f]{40}$'),
  "shown_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "chain_id", "key")
);
INSERT INTO "protocol"."shown_keys" ("user_id", "chain_id", "key")
  SELECT DISTINCT "user_id", "chain_id", lower(one) FROM "protocol"."followed_accounts", unnest("keys") AS one;
