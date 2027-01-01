-- One bill that several people pay, each with a code of their own. All parts of it say the same whole.
ALTER TABLE bank.till_sales ADD COLUMN split uuid;
ALTER TABLE bank.till_sales ADD COLUMN split_minor bigint;
ALTER TABLE bank.till_sales ADD COLUMN closed_ms bigint;
ALTER TABLE bank.till_sales ADD CONSTRAINT till_sales_split CHECK ((split IS NULL) = (split_minor IS NULL) AND (split_minor IS NULL OR minor <= split_minor));
ALTER TABLE bank.till_sales ADD CONSTRAINT till_sales_closed CHECK (closed_ms IS NULL OR arrived_ms IS NULL);
CREATE INDEX till_sales_split ON bank.till_sales(user_id, split) WHERE split IS NOT NULL;
COMMENT ON COLUMN bank.till_sales.closed_ms IS 'the shop called this code off, and the partner takes no payment for it any more';
