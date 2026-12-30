-- Which practice account of a person was last noted as the one that stands there, and since when (src/venue/reached-by-account.ts). A daily limit
-- reached since then was reached on it, so whoever notes the same account a second time, late, takes nothing back.
CREATE TABLE trade.practice_account_standing (
  user_id text NOT NULL,
  venue_id text NOT NULL,
  owner text NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  account text NOT NULL,
  since timestamptz NOT NULL,
  PRIMARY KEY (user_id, venue_id, owner)
);
