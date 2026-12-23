-- svc-notify · a price alert that carries an order: what the person typed, the candle that decides, what to prepare, and what became of it
--
-- Blank for every alert that only tells. The shape is `waitSchema` in packages/contracts/src/alert-wait.ts.

ALTER TABLE "notify"."price_alerts" ADD COLUMN IF NOT EXISTS "wait" jsonb;
