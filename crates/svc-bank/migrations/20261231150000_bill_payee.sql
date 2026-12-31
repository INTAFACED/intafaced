-- Who a bill goes to, when it was set up for them, and when its money left. A bill sent on to another payee is set up anew.
ALTER TABLE bank.dated_bills
  ADD COLUMN payee text NOT NULL DEFAULT 'practice-biller',
  ADD COLUMN set_up_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN early boolean NOT NULL DEFAULT false,
  ADD COLUMN told boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT dated_bills_early_was_sent CHECK (NOT early OR sent_at IS NOT NULL);
UPDATE bank.dated_bills b SET payee = t.token
  FROM bank.bank_orders o JOIN bank.bank_plans p ON p.id = o.plan JOIN bank.test_payees t ON t.id = p.payee AND t.user_id = p.user_id
  WHERE o.id = b.id;
UPDATE bank.dated_bills SET sent_at = due_at WHERE stage = 'paid';
UPDATE bank.dated_bills b SET sent_at = b.due_at FROM bank.bank_orders o
  WHERE o.id = b.id AND b.sent_at IS NULL AND o.stage IN ('submitting','accepted','on_way','arrived','review');
UPDATE bank.dated_bills SET told = true;
CREATE INDEX dated_bills_untold ON bank.dated_bills(set_up_at) WHERE NOT told;
COMMENT ON COLUMN bank.dated_bills.told IS 'the owner was told of this bill, or it was no larger bill to somebody new';
COMMENT ON COLUMN bank.dated_bills.payee IS 'the test bank''s name for the payee, never an account number';
COMMENT ON COLUMN bank.dated_bills.early IS 'left within a day of being set up, to somebody never paid before: it counts against NEW_PAYEE_FREE';
