-- Which process is sending an order, so that an order whose process died is free again in seconds and the order of a living one never is
-- (src/venue/who-sends.ts).
--
-- trade.order_senders: each running process says about once a second that it is there, by the clock of this database. While it lives it also holds an
-- advisory lock on its id, which Postgres lets go when the process is gone. Only who is silent and holds no lock counts as dead.
CREATE TABLE IF NOT EXISTS trade.order_senders (
  id uuid PRIMARY KEY,
  seen_at timestamptz NOT NULL
);

-- sending_by: who took sending_until. Blank: nobody can tell, and only the end of sending_until frees it.
-- goes_out_at: written right before the order goes to the exchange, each time. Blank: nothing of it ever went out.
-- resend_after: what a dead process had sent can still be on its way until then. Before that it is only looked for, never sent again.
ALTER TABLE trade.user_venue_actions ADD COLUMN IF NOT EXISTS sending_by uuid;
ALTER TABLE trade.user_venue_actions ADD COLUMN IF NOT EXISTS goes_out_at timestamptz;
ALTER TABLE trade.user_venue_actions ADD COLUMN IF NOT EXISTS resend_after timestamptz;
