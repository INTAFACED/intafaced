-- Reverses 20261212120000_protocol_bridge_transfers_left.sql. A left transfer becomes one waiting for its burn again,
-- so it counts towards the wallet's waiting cap once more; nothing was burned, so no funds move.
UPDATE "protocol"."bridge_transfers" SET "state" = 'awaiting_burn', "updated_at" = now() WHERE "state" = 'left';
ALTER TABLE "protocol"."bridge_transfers" DROP CONSTRAINT IF EXISTS "bridge_transfers_burn_ck";
ALTER TABLE "protocol"."bridge_transfers"
  ADD CONSTRAINT "bridge_transfers_burn_ck"
  CHECK ("state" = 'awaiting_burn' OR ("burn_tx" IS NOT NULL AND "burn_tx" ~ '^0x[0-9a-f]{64}$'));
ALTER TABLE "protocol"."bridge_transfers" DROP CONSTRAINT IF EXISTS "bridge_transfers_state_ck";
ALTER TABLE "protocol"."bridge_transfers"
  ADD CONSTRAINT "bridge_transfers_state_ck" CHECK ("state" IN ('awaiting_burn', 'burn_submitted', 'mint_ready', 'minted'));
