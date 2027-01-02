-- Dollars that go back to the wallet they came from, by the number of that refund. A number at the network runs out after an hour. Then the next one is taken,
-- for as long as it takes, and here stands how many have run out.
CREATE TABLE bank.dollars_back (
  number uuid PRIMARY KEY,
  paid uuid NOT NULL REFERENCES bank.bank_orders(id),
  missed integer NOT NULL DEFAULT 0 CHECK (missed >= 0),
  since_ms bigint NOT NULL,
  there_ms bigint
);
CREATE INDEX dollars_back_open ON bank.dollars_back(paid) WHERE there_ms IS NULL;
COMMENT ON COLUMN bank.dollars_back.missed IS 'so many of its numbers can never arrive any more, by the network''s final word. Nothing else moves it on';
