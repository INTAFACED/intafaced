-- intafaced:destructive what the other side of a transfer said is thrown away once: those rows don't say whom they were looked up for. It is only a copy, and is asked for again when a record needs it.
-- A person can delete a record, and what nobody has asked for in a long time goes by itself. With the last record of an address goes all of it.

-- When somebody last made it, opened it or took a file of it.
ALTER TABLE trader_record.records ADD COLUMN last_asked_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX records_last_asked ON trader_record.records (last_asked_at);
CREATE INDEX records_by_content ON trader_record.records (content_id);

-- Every row about an address hangs on its account now, so none can be left behind.
DROP TABLE trader_record.counterparts;
-- A transfer as the list of the address on the other side states it. That never changes.
CREATE TABLE trader_record.counterparts (
  -- Whose record needed it.
  looked_up_for text NOT NULL REFERENCES trader_record.accounts (address),
  address text NOT NULL,
  hash text NOT NULL,
  -- One transaction can hold several.
  position integer NOT NULL,
  time_ms bigint NOT NULL,
  delta jsonb NOT NULL,
  PRIMARY KEY (looked_up_for, address, hash, position)
);
