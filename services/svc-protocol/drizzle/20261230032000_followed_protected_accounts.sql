-- The protected accounts a person is warned about. Public addresses only; it gives nobody a right over the account.
-- `seen_block` is the last block whose events were told, so a restart misses none. `silence_said` names the last word about a silence.

CREATE TABLE "protocol"."followed_accounts" (
  "user_id" uuid NOT NULL,
  "chain_id" bigint NOT NULL,
  "account" text NOT NULL CONSTRAINT "followed_accounts_account_shape_ck" CHECK ("account" ~ '^0x[0-9a-fA-F]{40}$'),
  "seen_block" bigint NOT NULL,
  "silence_said" text,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("user_id", "chain_id", "account")
);

CREATE INDEX "followed_accounts_chain_idx" ON "protocol"."followed_accounts" ("chain_id");
