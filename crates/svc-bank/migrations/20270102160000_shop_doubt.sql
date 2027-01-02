-- How long whoever pays at a till waits before they are told to pay another way: each partner has its own, measured by its exam.
ALTER TABLE bank.shop_payments ADD COLUMN doubt_ms bigint NOT NULL DEFAULT 20000 CHECK (doubt_ms > 0);
COMMENT ON COLUMN bank.shop_payments.doubt_ms IS 'as the partner had it when this payment began, so a later change moves no open payment';
