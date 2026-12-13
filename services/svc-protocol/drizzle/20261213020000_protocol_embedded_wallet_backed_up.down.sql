-- Reverses 20261213020000_protocol_embedded_wallet_backed_up.sql. Only the time of a backup is forgotten, so the wallet
-- page asks for one again; no key, wallet or money is touched.
ALTER TABLE "protocol"."embedded_wallets" DROP COLUMN IF EXISTS "backed_up_at";
