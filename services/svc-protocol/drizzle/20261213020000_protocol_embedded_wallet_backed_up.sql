-- svc-protocol · the embedded wallet: when its owner kept a copy at their provider (#15396)
-- Reversal: 20261213020000_protocol_embedded_wallet_backed_up.down.sql
--
-- Set once, when the person's provider answered a key export or a new recovery passkey on their own screen. It holds no
-- key and no copy of one: only the time, so the wallet page can stop asking for a backup that is done.
ALTER TABLE "protocol"."embedded_wallets" ADD COLUMN IF NOT EXISTS "backed_up_at" timestamptz;
