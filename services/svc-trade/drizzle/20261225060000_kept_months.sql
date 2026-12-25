-- trade.kept_months · the statement of each month that is over, as a person was first told it (src/statements/kept-months.ts)
--
-- Rows are only ever added. An old month never changes: what a later count finds stands in the month in which it was found. Nothing here is a
-- balance, and nothing is paid or allowed by it.

CREATE TABLE IF NOT EXISTS trade.kept_month_openings (
  user_id text NOT NULL,
  account text NOT NULL,
  opening jsonb NOT NULL,
  kept_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, account)
);

CREATE TABLE IF NOT EXISTS trade.kept_months (
  user_id text NOT NULL,
  account text NOT NULL,
  id text NOT NULL CHECK (id ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  statement jsonb NOT NULL,
  kept_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, account, id),
  FOREIGN KEY (user_id, account) REFERENCES trade.kept_month_openings (user_id, account)
);
