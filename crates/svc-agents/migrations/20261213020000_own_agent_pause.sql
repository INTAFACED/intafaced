-- svc-agents · a person pauses their own agent, and resumes it (#15420)
-- Reversal: 20261213020000_own_agent_pause.down.sql
--
-- While paused_at is set the agent starts no run, and svc-trade, which asks own.policy.forService before it signs, sends
-- none of its orders. It is the person's own switch, apart from the staff's in agent_switches. It holds no balance.

ALTER TABLE "agents"."own_agents" ADD COLUMN IF NOT EXISTS "paused_at" timestamptz;
