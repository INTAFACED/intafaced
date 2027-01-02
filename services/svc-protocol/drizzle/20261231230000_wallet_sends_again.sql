-- What was handed in is kept as it was signed for a day, so the very same one can go in again when the network lost it. Before this, `wallet_sends` kept
-- neither the transaction nor its signature. No answer to a page and no log has it.
ALTER TABLE "protocol"."wallet_sends"
  ADD COLUMN "raw" text,
  ADD CONSTRAINT "wallet_sends_raw_shape_ck" CHECK ("raw" ~ '^0x02([0-9a-fA-F]{2})+$'),
  ADD CONSTRAINT "wallet_sends_raw_was_handed_in_ck" CHECK ("raw" IS NULL OR "hash" IS NOT NULL);
