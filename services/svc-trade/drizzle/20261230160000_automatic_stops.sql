-- How often what trades by itself was turned off (src/venue/by-itself.ts). `name` is one of them (`agent_plan:<id>`) or `everything`. An order of it is
-- signed only while this is as it was when the order was decided.
CREATE TABLE trade.automatic_stops (
  user_id text NOT NULL,
  name text NOT NULL,
  stops bigint NOT NULL DEFAULT 0 CHECK (stops >= 0),
  PRIMARY KEY (user_id, name)
);

-- What sent this order by itself. Null: a person did. Written with the signature.
ALTER TABLE trade.user_venue_actions ADD COLUMN IF NOT EXISTS sent_by text;
CREATE INDEX IF NOT EXISTS user_venue_actions_by_itself_unanswered_idx
  ON trade.user_venue_actions (user_id)
  WHERE sent_by IS NOT NULL AND signature IS NOT NULL AND (last_outcome ->> 'definite') IS DISTINCT FROM 'true';
