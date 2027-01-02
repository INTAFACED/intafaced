-- The key by which an account was somebody's own until another one owned it. That ends at once, and what happened is told some blocks later: their own
-- devices still have to hear that it was taken. Nothing but the warnings reads it.
ALTER TABLE "protocol"."followed_accounts" ADD COLUMN "own_was" text;
