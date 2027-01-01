-- What would open a wallet after the device it was made on is lost, so the app can say it in one line. We hold none of it.
-- passkeys: [{"credentialId": the public id the browser gave it, "synced": whether its keeper has a copy beside that device, null: nobody said}].
-- key_out_at: its owner took its key out to write it down.
-- unsaid_at: they had something beside it before we asked what. It may have been the key, so it counts for what it counted then, until all is replaced.
-- mail_back_at: since then a code mailed by the wallet's provider lets them back in, after a wait. Empty: none does.
ALTER TABLE "protocol"."embedded_wallets"
  ADD COLUMN "passkeys" jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN "key_out_at" timestamptz,
  ADD COLUMN "unsaid_at" timestamptz,
  ADD COLUMN "mail_back_at" timestamptz,
  ADD CONSTRAINT "embedded_wallets_passkeys_list" CHECK (jsonb_typeof("passkeys") = 'array' AND jsonb_array_length("passkeys") <= 20);
UPDATE "protocol"."embedded_wallets" SET "unsaid_at" = "backed_up_at" WHERE "backed_up_at" IS NOT NULL;
