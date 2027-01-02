-- The owner has signed a refund of that sale which waits for the sale to be final. Null: none waits, also after they cancelled it.
ALTER TABLE bank.till_refund_asks ADD COLUMN agreed_ms bigint;
COMMENT ON COLUMN bank.till_refund_asks.agreed_ms IS 'since when a refund of this sale is signed and hasn''t left; null again when it was cancelled';
