-- trade.user_venue_margin_use_marks · the margin-use warning on every linked venue account, on by default (#12388;
-- src/venue/margin-use-watch.ts). Reversal: 20261202130000_user_venue_margin_use.down.sql
--
-- The venue holds the account and its margin; nothing here is a balance, nothing is sent to the venue, and the ledger
-- posts nothing. For each person, account and owner margin-use level: whether the level is armed (the venue's margin use
-- was last read below it), which crossing it is on, and the margin use last read. A crossing is published under its
-- business key `margin-use:<user>:<venue>:<owner>:<sub-account or ->:<level>:<crossing>` before its mark is disarmed;
-- a crash between the two publishes the same key again and the consumer files it once.

CREATE TABLE IF NOT EXISTS trade.user_venue_margin_use_marks (
  user_id text NOT NULL CONSTRAINT user_venue_margin_use_marks_user_ck CHECK (length(btrim(user_id)) > 0),
  venue_id text NOT NULL,
  owner text NOT NULL CONSTRAINT user_venue_margin_use_marks_owner_ck CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  -- '-' for the main account, so the key holds no NULL.
  sub_account text NOT NULL,
  -- The owner's level in percent.
  level numeric(78, 18) NOT NULL CONSTRAINT user_venue_margin_use_marks_level_ck CHECK (level > 0),
  -- The crossing this level is on: one more each time it re-arms, so a business key is never reused.
  crossing integer NOT NULL CONSTRAINT user_venue_margin_use_marks_crossing_ck CHECK (crossing >= 0),
  armed boolean NOT NULL,
  -- The venue's margin use in percent, as last read.
  margin_use numeric(78, 18) NOT NULL,
  read_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, venue_id, owner, sub_account, level)
);
-- Home's read: the person's levels past their mark.
CREATE INDEX IF NOT EXISTS user_venue_margin_use_marks_past_idx ON trade.user_venue_margin_use_marks (user_id) WHERE NOT armed;
