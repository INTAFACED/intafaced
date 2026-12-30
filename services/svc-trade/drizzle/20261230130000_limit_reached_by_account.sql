-- What was noted on each practice account of a person as they left it (src/venue/reached-by-account.ts): when their own daily limit was seen reached,
-- by the desk (by_desk) and by their strategies (by_runs). `account` is the number the practice exchange gives an account; none is ever used twice.
CREATE TABLE trade.practice_limit_reached (
  user_id text NOT NULL,
  venue_id text NOT NULL,
  owner text NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  account text NOT NULL,
  by_desk timestamptz,
  by_runs timestamptz,
  PRIMARY KEY (user_id, venue_id, owner, account)
);
