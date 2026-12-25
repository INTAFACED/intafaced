-- Partial read indexes on trade.user_venue_actions for account reads (withdrawals, order labels,
-- agent approvals, recent signed orders, and venue protection orders).

CREATE INDEX IF NOT EXISTS user_venue_actions_signed_withdraw_idx
  ON trade.user_venue_actions (user_id, created_at, business_key)
  WHERE kind = 'withdraw' AND signature IS NOT NULL;

CREATE INDEX IF NOT EXISTS user_venue_actions_signed_order_kinds_idx
  ON trade.user_venue_actions (user_id, created_at, business_key)
  WHERE kind IN ('place_order', 'place_orders', 'replace_order') AND signature IS NOT NULL;

CREATE INDEX IF NOT EXISTS user_venue_actions_agent_approvals_idx
  ON trade.user_venue_actions (user_id, lower(prepared #>> '{intent,agentAddress}'))
  WHERE kind = 'approve_agent';

CREATE INDEX IF NOT EXISTS user_venue_actions_signed_orders_at_idx
  ON trade.user_venue_actions (user_id, signed_at DESC)
  WHERE signature IS NOT NULL AND kind IN ('place_order', 'place_orders');

CREATE INDEX IF NOT EXISTS user_venue_actions_signed_multi_orders_idx
  ON trade.user_venue_actions (user_id, kind, created_at, business_key)
  WHERE kind IN ('place_orders', 'replace_order') AND signature IS NOT NULL;

CREATE INDEX IF NOT EXISTS user_venue_actions_signed_triggers_idx
  ON trade.user_venue_actions (user_id, created_at, business_key)
  WHERE kind = 'place_order' AND signature IS NOT NULL AND jsonb_typeof(prepared #> '{intent,trigger}') = 'object';
