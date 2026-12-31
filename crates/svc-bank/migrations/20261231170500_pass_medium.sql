ALTER TABLE bank.test_bills DROP CONSTRAINT test_bills_medium_check,
  ADD CONSTRAINT test_bills_medium_check CHECK (medium IN ('virtual','metal','pass'));
