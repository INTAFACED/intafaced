-- On the beta, somebody whose wallet opens only with its passkey may ask for a second one that opens with their sign-in.
-- It lies in a table of its own, so the wallet they had is never changed. It is always a wallet of the TEST provider.

CREATE TABLE "protocol"."second_wallets" (
  "user_id" text PRIMARY KEY,
  "provider_wallet_id" text NOT NULL CONSTRAINT "second_wallets_provider_wallet_key" UNIQUE,
  "address" text NOT NULL CONSTRAINT "second_wallets_address_shape_ck" CHECK ("address" ~ '^0x[0-9a-fA-F]{40}$'),
  "created_at" timestamp with time zone NOT NULL
);
