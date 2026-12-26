-- trade.user_venue_urgent_reads & trade.user_venue_urgent_marks
-- Server-side closed-app urgent position watch (src/venue/urgent-notice-watch.ts).
--
-- Persists per-account read timestamps & position fingerprint so Hyperliquid request weight stays bounded
-- across restarts, and per-(user, account, symbol, danger) marks so each urgent notice fires at most once
-- per trade and danger until the condition genuinely clears.

CREATE TABLE IF NOT EXISTS trade.user_venue_urgent_reads (
  venue_id text NOT NULL,
  owner text NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  sub_account text NOT NULL,
  open boolean NOT NULL,
  positions_read_at timestamptz NOT NULL,
  orders_read_at timestamptz,
  fingerprint text NOT NULL,
  PRIMARY KEY (venue_id, owner, sub_account)
);

CREATE TABLE IF NOT EXISTS trade.user_venue_urgent_marks (
  user_id text NOT NULL CHECK (length(btrim(user_id)) > 0),
  venue_id text NOT NULL,
  owner text NOT NULL CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  sub_account text NOT NULL,
  symbol text NOT NULL CHECK (length(btrim(symbol)) > 0),
  danger text NOT NULL CHECK (danger IN ('forced_close', 'unprotected')),
  crossing integer NOT NULL CHECK (crossing >= 0),
  armed boolean NOT NULL,
  read_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, venue_id, owner, sub_account, symbol, danger)
);
