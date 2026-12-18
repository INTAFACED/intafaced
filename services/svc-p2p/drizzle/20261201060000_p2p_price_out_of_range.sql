-- P-ads-merchant-03 (J-p2p-03 #3): an ad whose price sits outside the owner's band around its pair's reference price
-- (`P2P_PRICE_MAX_DEVIATION_BPS`) is hidden from the board with the reason `price_out_of_range`, and the sweep brings it
-- back once it is inside. The reason may now be either the method removal's or the price guard's, and only on a paused ad.
-- Reversal: 20261201060000_p2p_price_out_of_range.down.sql
ALTER TABLE "p2p"."offers" DROP CONSTRAINT IF EXISTS "offers_pause_reason_ck";
ALTER TABLE "p2p"."offers" ADD CONSTRAINT "offers_pause_reason_ck"
  CHECK ("pause_reason" IS NULL OR ("pause_reason" IN ('method_removed', 'price_out_of_range') AND "status" = 'paused'));
