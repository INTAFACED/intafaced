-- svc-support · the owner's reply time on Help's "Ask a person" row (issue #15625)
-- Reversal: 20261213060000_contact_reply_time.down.sql
--
-- NOT tagged `intafaced:destructive`: it adds one nullable column. NULL until the owner sets it: nothing is seeded,
-- and until then Help says "A person answers here and by email" with no time.

ALTER TABLE "support"."contact_channels"
  ADD COLUMN IF NOT EXISTS "reply_time" text CHECK ("reply_time" IS NULL OR char_length("reply_time") BETWEEN 1 AND 80);
