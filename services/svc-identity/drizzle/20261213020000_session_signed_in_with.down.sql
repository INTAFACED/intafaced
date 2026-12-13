-- Reversal of 20261213020000_session_signed_in_with.sql
ALTER TABLE "identity"."sessions" DROP COLUMN IF EXISTS "signed_in_with";
