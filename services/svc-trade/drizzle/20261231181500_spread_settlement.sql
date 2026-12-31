-- A receipt for a start which never arrived. Its key stays withdrawn even after a restart.
CREATE TABLE IF NOT EXISTS trade.withdrawn_spread_starts (
  user_id text NOT NULL,
  owner text NOT NULL,
  client_key text NOT NULL,
  PRIMARY KEY (user_id, owner, client_key)
);
