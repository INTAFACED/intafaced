-- The name comes from the verified bank directory. Each review names the
-- preceding invoice, even when it was paid to a different account.
CREATE TABLE bank.received_invoices (
  plan uuid PRIMARY KEY REFERENCES bank.bank_plans(id),
  user_id text NOT NULL,
  name text NOT NULL,
  reference text NOT NULL,
  previous text NOT NULL,
  UNIQUE (user_id, name, reference),
  UNIQUE (user_id, name, previous)
);
