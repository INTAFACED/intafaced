-- Which account at INTAFACED a desk was opened from. Null: nobody was asked for one when it was opened.
ALTER TABLE payout_desk.firms ADD COLUMN account_id uuid;

-- What the front door says about who is signed in is good for a few minutes and does not say what for. Each opens one desk, so that a copy of it
-- opens none. A hash of it, until it has ended.
CREATE TABLE payout_desk.used_statements (
  hash text PRIMARY KEY CHECK (hash ~ '^[0-9a-f]{64}$'),
  ends_at timestamptz NOT NULL
);
CREATE INDEX used_statements_ended ON payout_desk.used_statements (ends_at);
