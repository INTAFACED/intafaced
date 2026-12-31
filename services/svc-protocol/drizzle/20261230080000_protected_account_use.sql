-- `since_block`: from here on the account's own history is read, for whoever has to see what an old key changed. Null: followed before this was kept.
ALTER TABLE "protocol"."followed_accounts" ADD COLUMN "since_block" bigint;
UPDATE "protocol"."followed_accounts" SET "since_block" = "seen_block";
CREATE INDEX "followed_accounts_account_idx" ON "protocol"."followed_accounts" ("chain_id", "account");

-- What guardians signed to bring somebody back, until enough of them have. They go on the chain anyway, and are good only for that one new key.
CREATE TABLE "protocol"."recovery_signatures" (
  "chain_id" bigint NOT NULL,
  "account" text NOT NULL,
  "new_owner" text NOT NULL,
  "round" numeric(20, 0) NOT NULL,
  "deadline" bigint NOT NULL,
  "signer" text NOT NULL,
  "signature" text NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  PRIMARY KEY ("chain_id", "account", "new_owner", "round", "deadline", "signer"),
  CONSTRAINT "recovery_signatures_shape_ck" CHECK (
    "account" ~ '^0x[0-9a-fA-F]{40}$' AND "new_owner" ~ '^0x[0-9a-fA-F]{40}$' AND "signer" ~ '^0x[0-9a-fA-F]{40}$'
    AND "signature" ~ '^0x[0-9a-fA-F]+$' AND length("signature") <= 4096
  )
);
CREATE INDEX "recovery_signatures_deadline_idx" ON "protocol"."recovery_signatures" ("deadline");
