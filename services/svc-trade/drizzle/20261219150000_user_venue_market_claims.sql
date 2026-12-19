-- trade.user_venue_market_claims · which action of a person holds a perpetual market until the venue has answered it
-- Reversal: 20261219150000_user_venue_market_claims.down.sql
--
-- One row per market and slot while an action that can change a position there is prepared, sent or unanswered. `market` is
-- venue|owner|sub-account|symbol. `slot` is `any` for an action that must be alone on its market, `close:<side>:<size>` for a close
-- at market (the size in whole ledger units, so a later full close can tell whether this one already closes as much), `exit:<key>`
-- for the protection engine's own exit. `held_until` ends a hold that was never signed; it is NULL from the first signature until
-- the action's outcome is known.
CREATE TABLE IF NOT EXISTS trade.user_venue_market_claims (
  market text NOT NULL CONSTRAINT user_venue_market_claims_market_ck CHECK (length(market) BETWEEN 4 AND 400),
  slot text NOT NULL CONSTRAINT user_venue_market_claims_slot_ck CHECK (slot = 'any' OR slot ~ '^close:(long|short):[0-9]+$' OR starts_with(slot, 'exit:')),
  user_id text NOT NULL,
  business_key text NOT NULL,
  held_until timestamptz,
  CONSTRAINT user_venue_market_claims_pk PRIMARY KEY (market, slot)
);

CREATE INDEX IF NOT EXISTS user_venue_market_claims_action ON trade.user_venue_market_claims (user_id, business_key);
