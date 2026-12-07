-- Reverses 20261130150000_p2p_ad_taker_requirements.sql. Every ad goes back to asking a taker nothing more.
ALTER TABLE "p2p"."offers" DROP CONSTRAINT IF EXISTS "offers_taker_requirements_ck";
ALTER TABLE "p2p"."offers" DROP COLUMN IF EXISTS "taker_requirements";
ALTER TABLE "p2p"."offers" DROP COLUMN IF EXISTS "auto_reply";
