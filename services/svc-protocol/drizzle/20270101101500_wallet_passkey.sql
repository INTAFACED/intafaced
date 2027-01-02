-- Which passkey opens the wallet, by the public id the browser gave it. A device that has several passkeys for this site then offers only that one.
-- Empty: the wallet was made before this was noted, or it opens without one.
ALTER TABLE "protocol"."embedded_wallets" ADD COLUMN "credential_id" text;
