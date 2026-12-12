-- svc-protocol · bridge transfers: a person may leave a transfer whose burn they never signed (#15346)
-- Reversal: 20261212120000_protocol_bridge_transfers_left.down.sql
--
-- A left row no longer counts among the wallet's transfers waiting for their burn, so its place is free at once. It
-- holds no burn hash (nothing was burned); if its burn still reaches the chain, the row moves on to burn_submitted.
ALTER TABLE "protocol"."bridge_transfers" DROP CONSTRAINT IF EXISTS "bridge_transfers_state_ck";
ALTER TABLE "protocol"."bridge_transfers"
  ADD CONSTRAINT "bridge_transfers_state_ck" CHECK ("state" IN ('awaiting_burn', 'left', 'burn_submitted', 'mint_ready', 'minted'));
ALTER TABLE "protocol"."bridge_transfers" DROP CONSTRAINT IF EXISTS "bridge_transfers_burn_ck";
ALTER TABLE "protocol"."bridge_transfers"
  ADD CONSTRAINT "bridge_transfers_burn_ck"
  CHECK ("state" IN ('awaiting_burn', 'left') OR ("burn_tx" IS NOT NULL AND "burn_tx" ~ '^0x[0-9a-f]{64}$'));
