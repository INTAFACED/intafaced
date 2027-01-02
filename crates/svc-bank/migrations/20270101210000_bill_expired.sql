-- The time to pay a bill can run out before the bank has taken it. Only that decision writes it, in the same step that stops the bill.
-- It is never read out of 'cancelled', where a skipped month, a stop and a duplicate end too.
ALTER TABLE bank.bank_orders
  ADD COLUMN expired_ms bigint,
  ADD COLUMN expiry_told boolean NOT NULL DEFAULT false;
CREATE INDEX bank_orders_expiry_untold ON bank.bank_orders(expired_ms) WHERE expired_ms IS NOT NULL AND NOT expiry_told;
COMMENT ON COLUMN bank.bank_orders.expired_ms IS 'when its time ran out. Until the stage is cancelled, the transfer may still have left';
COMMENT ON COLUMN bank.bank_orders.expiry_told IS 'its owner has been told that it did not go out';
