-- Store the exact matching-engine submit request built at placement (including trailing stop trail/mark,
-- GTD/GTT expireAt, iceberg displayQty, all-or-none, stop trigger, OCO legs and any other placement layer fields)
-- so recovery from `hold_unknown` never resubmits an order on terms the customer did not place.
ALTER TABLE "trade"."orders" ADD COLUMN IF NOT EXISTS "engine_request" jsonb;
