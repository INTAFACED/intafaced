-- A record is deleted by the key its maker got, and a reading that was interrupted goes on where it was.

-- SHA-256 of the key that came with the answer when it was made. Null: from before there were such keys, and then the link is enough.
ALTER TABLE trader_record.records ADD COLUMN delete_key_hash text;
-- The delete key follows from the key of the request. So that one is kept as a hash too, also of the records that are there.
UPDATE trader_record.records SET request_key = encode(sha256(convert_to(request_key, 'UTF8')), 'hex') WHERE request_key IS NOT NULL;

-- How far one reading has got, beyond the rows it has stored. Gone as soon as its records are ready or have failed.
CREATE TABLE trader_record.readings (
  address text NOT NULL REFERENCES trader_record.accounts (address),
  -- As in records, with -1 for the beginning.
  asked_from_ms bigint NOT NULL,
  saved_at timestamptz NOT NULL,
  state jsonb NOT NULL,
  PRIMARY KEY (address, asked_from_ms)
);
-- The answers of the look that is going on, as the exchange gave them, in the order they came. Gone with that look.
CREATE TABLE trader_record.reading_answers (
  address text NOT NULL REFERENCES trader_record.accounts (address),
  asked_from_ms bigint NOT NULL,
  look integer NOT NULL,
  n integer NOT NULL,
  request text NOT NULL,
  answer text NOT NULL,
  saved_at timestamptz NOT NULL,
  PRIMARY KEY (address, asked_from_ms, look, n)
);

-- The lowest, highest and last price of every day of a market that is over, for all records. Up to `to_day` nothing changes any more.
CREATE TABLE trader_record.day_prices (
  coin text NOT NULL,
  to_day integer NOT NULL,
  days jsonb NOT NULL,
  PRIMARY KEY (coin)
);
