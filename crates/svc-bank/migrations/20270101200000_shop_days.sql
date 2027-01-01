-- The partner's own statement of its rupiah, a day at a time, beside what we have. Every line is matched by its number and never by its date.
CREATE TABLE bank.shop_days (
  day date PRIMARY KEY,
  opening bigint NOT NULL,
  closing bigint NOT NULL,
  ended boolean NOT NULL,
  unexplained bigint NOT NULL CHECK (unexplained >= 0),
  checked_ms bigint NOT NULL,
  closed_ms bigint,
  CHECK (closed_ms IS NULL OR (ended AND unexplained = 0))
);
CREATE TABLE bank.shop_lines (
  ref text NOT NULL,
  kind text NOT NULL,
  day date NOT NULL REFERENCES bank.shop_days(day),
  minor bigint NOT NULL,
  at_ms bigint NOT NULL,
  PRIMARY KEY (ref, kind)
);
CREATE INDEX shop_lines_of_day ON bank.shop_lines(day);
COMMENT ON COLUMN bank.shop_days.day IS 'a day in Jakarta, as the partner counts it';
COMMENT ON COLUMN bank.shop_days.closed_ms IS 'null while a single rupiah is unexplained';
COMMENT ON COLUMN bank.shop_lines.minor IS 'whole rupiah, below zero when they left the partner';
