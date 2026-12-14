-- Reverse 20261213060000_contact_reply_time.sql
-- intafaced:destructive the owner's reply time is dropped; the contact channel log keeps every change that set it.
ALTER TABLE "support"."contact_channels" DROP COLUMN IF EXISTS "reply_time";
