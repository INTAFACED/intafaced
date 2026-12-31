CREATE TABLE bank.test_payees (
  id uuid PRIMARY KEY, user_id text NOT NULL, token text NOT NULL,
  name text NOT NULL, country text NOT NULL, tail text NOT NULL, currency text NOT NULL,
  UNIQUE (user_id,id), UNIQUE (user_id,token)
);
ALTER TABLE bank.dated_bills ADD COLUMN bank_routed boolean NOT NULL DEFAULT false;
CREATE TABLE bank.bank_plans (
  id uuid PRIMARY KEY, user_id text NOT NULL, payee uuid NOT NULL,
  minor bigint NOT NULL CHECK(minor>0), debit bigint NOT NULL CHECK(debit>0),
  source text NOT NULL CHECK(source IN ('bill','new')),
  cadence text NOT NULL CHECK(cadence IN ('once','weekly','monthly')),
  times smallint NOT NULL CHECK(times BETWEEN 1 AND 12), first_ms bigint NOT NULL,
  FOREIGN KEY(user_id,payee) REFERENCES bank.test_payees(user_id,id)
);
CREATE INDEX bank_plans_by_user ON bank.bank_plans(user_id);
CREATE TABLE bank.bank_orders (
  id uuid PRIMARY KEY REFERENCES bank.dated_bills(id), plan uuid NOT NULL REFERENCES bank.bank_plans(id),
  occurrence smallint NOT NULL, due_ms bigint NOT NULL, retry_ms bigint NOT NULL,
  stage text NOT NULL DEFAULT 'waiting' CHECK(stage IN ('waiting','reserved','cancelling','cancelled','submitting','accepted','on_way','arrived','stopped','returned','review')),
  UNIQUE(plan,occurrence)
);
CREATE INDEX bank_orders_due ON bank.bank_orders(retry_ms,id) WHERE stage NOT IN ('returned','stopped','cancelled','review');
