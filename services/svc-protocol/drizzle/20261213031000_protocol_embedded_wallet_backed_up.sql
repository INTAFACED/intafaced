-- svc-protocol · when the person first backed up their embedded wallet (#15392): they took a copy of the key from the
-- provider, or added a recovery passkey there. A time and nothing else: the key never reaches INTAFACED.
-- Reversal: 20261213031000_protocol_embedded_wallet_backed_up.down.sql
ALTER TABLE "protocol"."embedded_wallets" ADD COLUMN IF NOT EXISTS "backed_up_at" timestamptz;
