-- trade.server_venue_agent_keys · lifecycle of server-held venue agent keys on the person's main account
-- (src/venue/server-agent-keys.ts). Reversal: 20261203040000_server_venue_agent_keys.down.sql
--
-- Nothing here is a balance, and no private key is ever stored. Each key is derived deterministically from
-- TRADE_AGENT_KEY_SEED, user_id, owner and generation (0, 1, 2, ...). Every approval carries an end date (valid_until)
-- within the venue's 180-day limit. Stopping the last use of a key or freezing the account moves active and pending
-- renewal rows to 'stopped' at once so our server stops signing immediately, offers revoke_agent to the wallet while the
-- venue still lists the address, and rotates to a new generation when the feature is turned on again so an approved
-- address is never approved again.

CREATE TABLE IF NOT EXISTS trade.server_venue_agent_keys (
  user_id        text NOT NULL CONSTRAINT server_venue_agent_keys_user_ck CHECK (length(btrim(user_id)) > 0),
  venue_id       text NOT NULL,
  owner          text NOT NULL CONSTRAINT server_venue_agent_keys_owner_ck CHECK (owner ~ '^0x[0-9a-f]{40}$'),
  kind           text NOT NULL CONSTRAINT server_venue_agent_keys_kind_ck
    CHECK (kind IN ('recurring-buys', 'grid-bots', 'auto-top-up', 'protections', 'spot-orders')),
  generation     integer NOT NULL CONSTRAINT server_venue_agent_keys_gen_ck CHECK (generation >= 0),
  agent_address  text NOT NULL CONSTRAINT server_venue_agent_keys_agent_ck CHECK (agent_address ~ '^0x[0-9a-f]{40}$'),
  valid_until    timestamptz NOT NULL,
  status         text NOT NULL CONSTRAINT server_venue_agent_keys_status_ck
    CHECK (status IN ('active', 'pending_renewal', 'stopped')),
  stopped_reason text,
  stopped_at     timestamptz,
  created_at     timestamptz NOT NULL,
  PRIMARY KEY (user_id, venue_id, owner, kind, generation)
);

CREATE UNIQUE INDEX IF NOT EXISTS server_venue_agent_keys_active_uq
  ON trade.server_venue_agent_keys (user_id, venue_id, owner, kind)
  WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS server_venue_agent_keys_renewal_uq
  ON trade.server_venue_agent_keys (user_id, venue_id, owner, kind)
  WHERE status = 'pending_renewal';
CREATE INDEX IF NOT EXISTS server_venue_agent_keys_user_idx
  ON trade.server_venue_agent_keys (user_id, kind);
