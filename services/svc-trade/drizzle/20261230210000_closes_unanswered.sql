-- Whose an account is (src/venue/account-use.ts): an order of theirs that closes what a run left open has its account until it has a definite answer,
-- like a move of its money, and is found here.
CREATE INDEX IF NOT EXISTS user_venue_actions_closes_unanswered_idx
  ON trade.user_venue_actions (venue_id, lower(prepared #>> '{account,subAccount}'))
  WHERE kind = 'place_order' AND starts_with(business_key, 'run-close:') AND signature IS NOT NULL
    AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true';
