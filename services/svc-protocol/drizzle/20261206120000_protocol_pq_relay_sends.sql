-- svc-protocol · the daily cap on the post-quantum account relayer's sends (#13748)
-- Reversal: 20261206120000_protocol_pq_relay_sends.down.sql
--
-- One row per call a person handed the relayer, which pays its gas, under its business key
-- (pq-relay:<personId>:<hash of the exact call>), on the UTC day it was sent. No money and no key material: the ledger
-- posts nothing.

CREATE TABLE IF NOT EXISTS "protocol"."pq_relay_sends" (
  "key"        text NOT NULL,
  "user_id"    text NOT NULL,
  -- YYYY-MM-DD, UTC.
  "day"        text NOT NULL,
  "created_at" timestamptz NOT NULL,
  PRIMARY KEY ("key", "day"),
  CONSTRAINT "pq_relay_sends_day_ck" CHECK ("day" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  CONSTRAINT "pq_relay_sends_key_ck" CHECK ("key" LIKE 'pq-relay:' || "user_id" || ':%')
);
CREATE INDEX IF NOT EXISTS "pq_relay_sends_day_idx" ON "protocol"."pq_relay_sends" ("day", "user_id");
