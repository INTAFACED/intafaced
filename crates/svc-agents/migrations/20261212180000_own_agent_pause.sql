-- svc-agents · an owner pauses their own agent (intafaced#15412, the agent page's Pause)
-- Reversal: 20261212180000_own_agent_pause.down.sql
--
-- One row while the owner has paused the agent: own_agent_switch reads it as "paused", so every gate that runs only an
-- active agent (sessions, runs, tool calls, background and scheduled runs, svc-trade's policy door) refuses it. Resume
-- deletes the row. Staff's quarantine (agent_switches) and a kind switch are separate rows and still win. No balance.

CREATE TABLE IF NOT EXISTS "agents"."own_agent_pauses" (
  "agent_id" uuid PRIMARY KEY,
  "owner_id" text NOT NULL,
  "paused_at" timestamptz NOT NULL DEFAULT now()
);
