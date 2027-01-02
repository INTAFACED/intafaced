ALTER TABLE bank.till_sales ADD COLUMN cash_back boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN bank.till_sales.cash_back IS 'the partner behind this code gives nothing back to guests, so the shop does it in cash. Said before the guest pays';
