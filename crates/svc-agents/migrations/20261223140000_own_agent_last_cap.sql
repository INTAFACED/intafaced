-- The last cap a person gave their agent. It stays when the cap is cleared, so a higher one afterwards still counts as looser.

ALTER TABLE agents.own_agents ADD COLUMN last_per_session_cap numeric(38,18);

UPDATE agents.own_agents a
   SET last_per_session_cap = COALESCE(
       a.per_session_cap,
       (SELECT v.per_session_cap
          FROM agents.own_agent_versions v
         WHERE v.agent_id = a.id AND v.per_session_cap IS NOT NULL
         ORDER BY v.version DESC
         LIMIT 1));
