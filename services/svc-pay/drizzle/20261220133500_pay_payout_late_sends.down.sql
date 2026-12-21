-- Reversal of the matching up migration. The rows are rail facts; dropping them loses the evidence of a late send,
-- so only roll this back on a stack that holds no real payouts.
DROP TABLE IF EXISTS "pay"."payout_late_sends";
