-- When a press was last looked at to be counted and handed in. For a moment after that the same payment under another number waits, so only one is counted.
ALTER TABLE "protocol"."wallet_sends" ADD COLUMN "claimed_at" timestamp with time zone;
