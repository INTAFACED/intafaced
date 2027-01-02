ALTER TABLE bank.test_bills ADD COLUMN pass_return boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT test_bills_medium_check,
  ADD CONSTRAINT test_bills_medium_check CHECK (medium IN ('virtual','metal','pass'));
