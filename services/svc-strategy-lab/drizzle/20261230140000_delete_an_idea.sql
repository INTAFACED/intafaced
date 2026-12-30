-- intafaced:destructive no data goes: a day somebody has seen stays seen when its idea is deleted, so seen_days.idea_id may be empty.
SET LOCAL search_path TO strategy_lab;

-- What stays of an idea somebody deleted: how often they tried, when, and one bare number for each try. The luck check needs exactly that,
-- or deleting the bad ones would make luck look like skill. No name, words, rules, trades or money.
CREATE TABLE gone_tests (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts,
  coin text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('try', 'final')),
  -- Return per day over its spread, as the luck check reads it. Null: the test never had a result.
  daily_sharpe double precision,
  started_at timestamptz NOT NULL,
  finished_at timestamptz
);
CREATE INDEX gone_tests_by_market ON gone_tests (account_id, coin);
CREATE TABLE gone_ideas (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts,
  coin text NOT NULL,
  tries_elsewhere integer NOT NULL CHECK (tries_elsewhere >= 0),
  created_at timestamptz NOT NULL
);
CREATE INDEX gone_ideas_by_market ON gone_ideas (account_id, coin);
-- Only so that deleting does not give back what somebody has used of the hour.
CREATE TABLE gone_drafts (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts,
  created_at timestamptz NOT NULL
);
CREATE INDEX gone_drafts_by_account ON gone_drafts (account_id, created_at);

-- A day stays seen when the idea that showed it is gone.
ALTER TABLE seen_days ALTER COLUMN idea_id DROP NOT NULL;
CREATE INDEX seen_days_by_idea ON seen_days (idea_id);
-- Made by the lab to try a strategy on another market. It goes with the idea it was made for.
ALTER TABLE ideas ADD COLUMN for_markets boolean NOT NULL DEFAULT false;
CREATE INDEX ideas_by_test_set ON ideas (test_set);
CREATE INDEX ideas_by_held_set ON ideas (held_set);
CREATE INDEX tests_by_strategy ON tests (strategy_id);
CREATE INDEX strategies_by_draft ON strategies (draft_id);

-- What the person never said and the lab filled in. Null: from before this was kept, so nobody knows.
ALTER TABLE drafts ADD COLUMN not_named text[];
