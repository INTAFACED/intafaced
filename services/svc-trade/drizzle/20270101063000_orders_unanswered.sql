-- An order by hand that was signed and has no definite answer can still open something on its account (src/venue/account-use.ts). A start that takes the
-- account asks for those of its person, and there are never many.
CREATE INDEX IF NOT EXISTS user_venue_actions_orders_unanswered_idx
  ON trade.user_venue_actions (user_id, signed_at)
  WHERE kind IN ('place_order', 'place_orders', 'amend_order', 'replace_order', 'move_trigger', 'move_position') AND signature IS NOT NULL
    AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true';
