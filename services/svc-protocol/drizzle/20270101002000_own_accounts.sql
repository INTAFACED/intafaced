-- Since when a person knows that we take this account for their own, and by which main key. What they send there a day later is no payment. Nothing here
-- knows whether they were told of the ones from before, so those begin once their key is shown again. An account that leaves the list takes it along.
ALTER TABLE "protocol"."followed_accounts"
  ADD COLUMN "own_key" text CONSTRAINT "followed_accounts_own_key_shape_ck" CHECK ("own_key" ~ '^0x[0-9a-f]{40}$'),
  ADD COLUMN "own_since" timestamp with time zone,
  ADD CONSTRAINT "followed_accounts_own_whole_ck" CHECK (("own_key" IS NULL) = ("own_since" IS NULL));
