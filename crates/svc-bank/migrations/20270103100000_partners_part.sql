-- What the partner that pays a shop asks beyond the rupiah at the rate it names. It stands in the one total that leaves, and the customer reads it by name.
ALTER TABLE bank.shop_payments ADD COLUMN theirs bigint CHECK (theirs >= 0);
COMMENT ON COLUMN bank.shop_payments.theirs IS 'cents of the plan''s debit, set once when it is written. Null: paid before this was written down, so nobody says that there was none';
