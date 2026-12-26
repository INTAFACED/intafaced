-- intafaced:destructive following moves from the address to the records that want it, so accounts.followed_at goes. Nothing is lost: each one that is set becomes a mark first.
-- Everybody who asks gets a record of their own. The reading behind it is still done once, and what came out of it is kept once.

-- What came out of a reading. The records of all who had asked by then share it.
CREATE TABLE trader_record.contents (
  id uuid PRIMARY KEY
);
INSERT INTO trader_record.contents (id) SELECT id FROM trader_record.records WHERE state = 'ready';

ALTER TABLE trader_record.records ADD COLUMN content_id uuid REFERENCES trader_record.contents (id);
UPDATE trader_record.records SET content_id = id WHERE state = 'ready';
ALTER TABLE trader_record.records ADD CHECK ((state = 'ready') = (content_id IS NOT NULL));

ALTER TABLE trader_record.record_events DROP CONSTRAINT record_events_record_id_fkey;
ALTER TABLE trader_record.record_events RENAME COLUMN record_id TO content_id;
ALTER TABLE trader_record.record_events ADD FOREIGN KEY (content_id) REFERENCES trader_record.contents (id);
ALTER TABLE trader_record.record_files DROP CONSTRAINT record_files_record_id_fkey;
ALTER TABLE trader_record.record_files RENAME COLUMN record_id TO content_id;
ALTER TABLE trader_record.record_files ADD FOREIGN KEY (content_id) REFERENCES trader_record.contents (id);

-- The key a request came with, and a hash of what it asked for. The same request again is the same record, for ever. Null: from before.
ALTER TABLE trader_record.records ADD COLUMN request_key text, ADD COLUMN request_hash text;
CREATE UNIQUE INDEX records_by_request ON trader_record.records (request_key);

-- Whether this record wants its address followed. An address is followed as long as one of its records does.
ALTER TABLE trader_record.records ADD COLUMN follows boolean NOT NULL DEFAULT false;
-- The mark goes to the record that was asked for with it: it was made in the same transaction, so at the same moment.
UPDATE trader_record.records SET follows = true WHERE id IN (
  SELECT DISTINCT ON (r.address) r.id FROM trader_record.records r JOIN trader_record.accounts a USING (address)
  WHERE a.followed_at IS NOT NULL ORDER BY r.address, (r.created_at <= a.followed_at) DESC, r.created_at DESC
);
ALTER TABLE trader_record.accounts DROP COLUMN followed_at;
CREATE INDEX records_that_follow ON trader_record.records (address) WHERE follows;

-- Several can wait for one reading now.
DROP INDEX trader_record.records_one_at_a_time;
CREATE INDEX records_being_read ON trader_record.records (address, COALESCE(asked_from_ms, -1)) WHERE state = 'reading';
