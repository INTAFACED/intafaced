-- trade.user_venue_trade_limits · the person's opt-in "Trade limit" on their own venue account (src/venue/trade-limit.ts,
-- J-derivatives-35 #8). Reversal: 20261211140000_user_venue_trade_limits.down.sql
--
-- A setting, never a balance: nothing is sent to the venue and the ledger posts nothing. At most `per_hour` opening
-- orders in any hour and `per_day` in the UTC day, counted from the venue's own order history since `counts_from`
-- (when the limit was last turned on); past either, a new opening order warns (advisory) or is refused (blocking). A
-- reducing order is never counted or held. A stricter change applies at once; a looser one waits in the pending columns
-- until `pending_effective_at`, 24 hours after it was asked.

CREATE TABLE IF NOT EXISTS trade.user_venue_trade_limits (
  user_id text NOT NULL CONSTRAINT user_venue_trade_limits_user_ck CHECK (length(btrim(user_id)) > 0),
  venue_id text NOT NULL,
  owner text NOT NULL CONSTRAINT user_venue_trade_limits_owner_ck CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  -- The terms in force: mode NULL while the limit is off; at least one cap while it is on.
  mode text CONSTRAINT user_venue_trade_limits_mode_ck CHECK (mode IS NULL OR mode IN ('advisory', 'blocking')),
  per_hour integer CONSTRAINT user_venue_trade_limits_per_hour_ck CHECK (per_hour IS NULL OR per_hour BETWEEN 1 AND 1000),
  per_day integer CONSTRAINT user_venue_trade_limits_per_day_ck CHECK (per_day IS NULL OR per_day BETWEEN 1 AND 1000),
  pending boolean NOT NULL DEFAULT false,
  pending_mode text CONSTRAINT user_venue_trade_limits_pending_mode_ck CHECK (pending_mode IS NULL OR pending_mode IN ('advisory', 'blocking')),
  pending_per_hour integer CONSTRAINT user_venue_trade_limits_pending_per_hour_ck CHECK (pending_per_hour IS NULL OR pending_per_hour BETWEEN 1 AND 1000),
  pending_per_day integer CONSTRAINT user_venue_trade_limits_pending_per_day_ck CHECK (pending_per_day IS NULL OR pending_per_day BETWEEN 1 AND 1000),
  pending_effective_at timestamptz,
  counts_from timestamptz,
  created_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (user_id, venue_id, owner),
  CONSTRAINT user_venue_trade_limits_terms_ck CHECK (
    (mode IS NULL AND per_hour IS NULL AND per_day IS NULL) OR (mode IS NOT NULL AND (per_hour IS NOT NULL OR per_day IS NOT NULL))
  ),
  CONSTRAINT user_venue_trade_limits_pending_terms_ck CHECK (
    (pending_mode IS NULL AND pending_per_hour IS NULL AND pending_per_day IS NULL)
    OR (pending_mode IS NOT NULL AND (pending_per_hour IS NOT NULL OR pending_per_day IS NOT NULL))
  ),
  CONSTRAINT user_venue_trade_limits_pending_ck CHECK (
    (pending AND pending_effective_at IS NOT NULL) OR (NOT pending AND pending_mode IS NULL AND pending_effective_at IS NULL)
  ),
  CONSTRAINT user_venue_trade_limits_counts_from_ck CHECK (mode IS NULL OR counts_from IS NOT NULL)
);
