-- trade.user_venue_own_agent_plans, trade.user_venue_own_agent_events · the rules a person's own agent trades by when it is
-- made from a trading template, and what it did that is not an order (#15420; src/venue/own-agent-plans.ts).
-- Reversal: 20261213030000_user_venue_own_agent_plans.down.sql
--
-- Rules are never money: an order a plan sends goes through the agent's allowance (trade.user_venue_own_agent_draws), so
-- its amount, its end and its revocation hold here too. state names the next order before it is sent, so a pass that dies
-- there sends that same order again and no other. rev moves with every write: a pass that lost the row writes nothing.

CREATE TABLE IF NOT EXISTS trade.user_venue_own_agent_plans (
  user_id text NOT NULL CONSTRAINT user_venue_own_agent_plans_user_ck CHECK (length(btrim(user_id)) > 0),
  -- svc-agents' id of the person's own agent: an opaque id here, never a join.
  agent_id uuid NOT NULL,
  plan_id uuid NOT NULL,
  rules jsonb NOT NULL CONSTRAINT user_venue_own_agent_plans_rules_ck CHECK (rules ->> 'kind' IN ('grid', 'dca', 'rebalance', 'stop')),
  region text NOT NULL,
  status text NOT NULL CONSTRAINT user_venue_own_agent_plans_status_ck CHECK (status IN ('ready', 'running', 'stopped')),
  state jsonb NOT NULL,
  rev integer NOT NULL DEFAULT 0,
  next_at timestamptz,
  last_code text,
  created_at timestamptz NOT NULL,
  started_at timestamptz,
  stopped_at timestamptz,
  PRIMARY KEY (user_id, agent_id),
  CONSTRAINT user_venue_own_agent_plans_running_ck CHECK ((status = 'running') = (next_at IS NOT NULL))
);
-- One plan id, ever: an order id is derived from it.
CREATE UNIQUE INDEX IF NOT EXISTS user_venue_own_agent_plans_plan_uq ON trade.user_venue_own_agent_plans (plan_id);
CREATE INDEX IF NOT EXISTS user_venue_own_agent_plans_due_idx ON trade.user_venue_own_agent_plans (next_at) WHERE status = 'running';

CREATE TABLE IF NOT EXISTS trade.user_venue_own_agent_events (
  user_id text NOT NULL,
  agent_id uuid NOT NULL,
  event_key text NOT NULL,
  kind text NOT NULL CONSTRAINT user_venue_own_agent_events_kind_ck CHECK (kind IN ('refused', 'stop_set', 'started', 'stopped')),
  detail jsonb NOT NULL,
  at timestamptz NOT NULL,
  PRIMARY KEY (user_id, event_key)
);
CREATE INDEX IF NOT EXISTS user_venue_own_agent_events_agent_idx ON trade.user_venue_own_agent_events (user_id, agent_id, at DESC);
