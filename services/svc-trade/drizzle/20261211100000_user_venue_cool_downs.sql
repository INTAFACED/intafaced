-- trade.user_venue_cool_downs · the person's opt-in "Cool down after a loss" on their own venue account
-- (src/venue/cool-down.ts, J-derivatives-35 #7), and trade.user_venue_cool_down_warnings · each opening order they
-- placed inside it while it was set to warn. Reversal: 20261211100000_user_venue_cool_downs.down.sql
--
-- A setting and a record of warnings, never a balance: nothing is sent to the venue and the ledger posts nothing. For
-- `minutes` after a losing close read from the venue's own fills, a new opening order warns (advisory) or is refused
-- (blocking); a reduce-only exit is never held. A stricter change applies at once; a looser one waits in the pending
-- columns until `pending_effective_at`, 24 hours after it was asked. The trade journal's "keeping my rules" line leaves
-- out a trade whose opening fill carries a warned client order id (J-portfolio-19 #6).

CREATE TABLE IF NOT EXISTS trade.user_venue_cool_downs (
  user_id text NOT NULL CONSTRAINT user_venue_cool_downs_user_ck CHECK (length(btrim(user_id)) > 0),
  venue_id text NOT NULL,
  owner text NOT NULL CONSTRAINT user_venue_cool_downs_owner_ck CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  -- The terms in force: both NULL while the cool-down is off.
  mode text CONSTRAINT user_venue_cool_downs_mode_ck CHECK (mode IS NULL OR mode IN ('advisory', 'blocking')),
  minutes integer CONSTRAINT user_venue_cool_downs_minutes_ck CHECK (minutes IS NULL OR minutes BETWEEN 1 AND 1440),
  pending boolean NOT NULL DEFAULT false,
  pending_mode text CONSTRAINT user_venue_cool_downs_pending_mode_ck CHECK (pending_mode IS NULL OR pending_mode IN ('advisory', 'blocking')),
  pending_minutes integer CONSTRAINT user_venue_cool_downs_pending_minutes_ck CHECK (pending_minutes IS NULL OR pending_minutes BETWEEN 1 AND 1440),
  pending_effective_at timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, venue_id, owner),
  CONSTRAINT user_venue_cool_downs_terms_ck CHECK ((mode IS NULL) = (minutes IS NULL)),
  CONSTRAINT user_venue_cool_downs_pending_terms_ck CHECK ((pending_mode IS NULL) = (pending_minutes IS NULL)),
  CONSTRAINT user_venue_cool_downs_pending_ck CHECK (
    (pending AND pending_effective_at IS NOT NULL) OR (NOT pending AND pending_mode IS NULL AND pending_effective_at IS NULL)
  )
);

CREATE TABLE IF NOT EXISTS trade.user_venue_cool_down_warnings (
  user_id text NOT NULL CONSTRAINT user_venue_cool_down_warnings_user_ck CHECK (length(btrim(user_id)) > 0),
  venue_id text NOT NULL,
  owner text NOT NULL CONSTRAINT user_venue_cool_down_warnings_owner_ck CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  venue_client_order_id text NOT NULL CONSTRAINT user_venue_cool_down_warnings_cloid_ck CHECK (venue_client_order_id ~ '^0x[0-9a-f]{32}$'),
  minutes integer NOT NULL CONSTRAINT user_venue_cool_down_warnings_minutes_ck CHECK (minutes BETWEEN 1 AND 1440),
  loss_fill_id text NOT NULL CONSTRAINT user_venue_cool_down_warnings_loss_ck CHECK (length(btrim(loss_fill_id)) > 0),
  loss_at timestamptz NOT NULL,
  warned_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, venue_id, owner, venue_client_order_id)
);
