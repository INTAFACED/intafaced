-- P-ads-merchant-04 (J-p2p-03 #5): an ad's counterparty requirements. No balance is stored here.
--
-- `offers.taker_requirements`: what a taker must have to take the ad, as JSON
-- `{"minKycTier"?, "minCompletedOrders"?, "minCompletionRatePct"?}` (strings), or null when the ad asks nothing more.
-- Written once at post and copied on relist; checked at take before anything is reserved.
-- `offers.auto_reply`: the message the advertiser sets to greet a taker, screened by the ad content rules like the
-- terms; '' when the ad has none. Written at post and copied on relist.
-- Reversal: 20261130150000_p2p_ad_taker_requirements.down.sql
ALTER TABLE "p2p"."offers" ADD COLUMN IF NOT EXISTS "taker_requirements" jsonb;
ALTER TABLE "p2p"."offers" DROP CONSTRAINT IF EXISTS "offers_taker_requirements_ck";
ALTER TABLE "p2p"."offers" ADD CONSTRAINT "offers_taker_requirements_ck"
  CHECK ("taker_requirements" IS NULL OR jsonb_typeof("taker_requirements") = 'object');
ALTER TABLE "p2p"."offers" ADD COLUMN IF NOT EXISTS "auto_reply" text NOT NULL DEFAULT '';
