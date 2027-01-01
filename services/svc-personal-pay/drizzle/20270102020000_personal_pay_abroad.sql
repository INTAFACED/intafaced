-- Shops in other countries, paid by the code at their till. What leaves the wallet is a payment in `spends`, under the same id; this is what belongs to the
-- shop: which code it was, and what the partner said.
CREATE TABLE personal_pay.abroad_payments (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  code text NOT NULL,
  -- The code is one bill.
  once boolean NOT NULL,
  word text CHECK (word IN ('made', 'not_made')),
  word_signature text CHECK (word_signature ~ '^0x[0-9a-f]{130}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((word IS NULL) = (word_signature IS NULL))
);
CREATE INDEX abroad_payments_waiting ON personal_pay.abroad_payments (created_at) WHERE word IS NULL;
CREATE INDEX abroad_payments_bill ON personal_pay.abroad_payments (owner, md5(code)) WHERE once;

-- The rates that somebody was shown, for as long as they may say yes to them. The newest of each currency stays: the next one is measured by it.
CREATE TABLE personal_pay.abroad_rates (
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- Milliseconds since 1970, as its sources said it.
  at bigint NOT NULL,
  per_dollar numeric(60) NOT NULL CHECK (per_dollar > 0),
  sources text NOT NULL,
  PRIMARY KEY (currency, at)
);
-- A rate that jumped closes its currency, until somebody has looked and takes the row away. A restart doesn't forget it.
CREATE TABLE personal_pay.abroad_jumps (currency text PRIMARY KEY, seen text NOT NULL, at timestamptz NOT NULL DEFAULT now());

-- The book of the made-up partner, in practice alone. A real one keeps their own.
CREATE TABLE personal_pay.practice_partner (
  id text PRIMARY KEY CHECK (id ~ '^0x[0-9a-f]{64}$'),
  code text NOT NULL,
  made boolean NOT NULL,
  told boolean NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX practice_partner_code ON personal_pay.practice_partner (md5(code)) WHERE made;
