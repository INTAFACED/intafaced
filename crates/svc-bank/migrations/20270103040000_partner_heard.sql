-- When the partner last said how this payment stands. While it is silent, whoever paid reads how old that is.
ALTER TABLE bank.bank_orders ADD COLUMN heard_ms bigint;
COMMENT ON COLUMN bank.bank_orders.heard_ms IS 'the partner''s last answer about this payment. Null: none yet, or from before this was written down';
