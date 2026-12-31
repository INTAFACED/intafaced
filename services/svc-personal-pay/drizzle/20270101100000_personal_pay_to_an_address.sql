-- intafaced:destructive `to_user` may be empty, and no row is touched: the check below still asks for it on everything but a payment to an address.
-- A payment can also go to the address of a wallet, with nobody's name to it. Then nobody here has it as theirs but the one who pays.
ALTER TABLE personal_pay.payments ALTER COLUMN to_user DROP NOT NULL;
ALTER TABLE personal_pay.payments ADD CONSTRAINT payments_to_an_address
  CHECK (CASE WHEN to_user IS NULL THEN kind = 'send' AND to_handle = '' ELSE to_handle <> '' END);
