-- The part of our app fee that belongs to the leader of the desk an order's owner joined (src/partner-desk/).
--
-- partner_desk_terms: what svc-partner-desk last answered about an account, for the moments when it is away. terms NULL: they left.
-- user_venue_actions.leader_part: what an order carried for a leader, or that nobody could say, written with the row. leader_part_state is what is
-- still to do about it. Only an order that nobody could say it of ('to_check') gets the terms that were found later, and a state that says
-- it is over never changes again. Both NULL: the owner was in no desk, or the order carries no fee.
CREATE TABLE IF NOT EXISTS trade.partner_desk_terms (
  account text PRIMARY KEY CHECK (account ~ '^0x[0-9a-f]{40}$'),
  terms jsonb,
  read_at timestamptz NOT NULL
);

ALTER TABLE trade.user_venue_actions
  ADD COLUMN IF NOT EXISTS leader_part jsonb,
  ADD COLUMN IF NOT EXISTS leader_part_state text
    CHECK (leader_part_state IN ('to_report', 'to_check', 'done', 'missed', 'report_refused'));

CREATE INDEX IF NOT EXISTS user_venue_actions_leader_part_open ON trade.user_venue_actions (signed_at)
  WHERE leader_part_state IN ('to_report', 'to_check') AND signature IS NOT NULL;
CREATE INDEX IF NOT EXISTS user_venue_actions_leader_part_missed ON trade.user_venue_actions (venue_id, signed_at)
  WHERE leader_part_state IN ('missed', 'report_refused');

CREATE OR REPLACE FUNCTION trade.user_venue_actions_write_once() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'trade.user_venue_actions: a prepared action is never deleted.' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.user_id IS DISTINCT FROM OLD.user_id OR NEW.business_key IS DISTINCT FROM OLD.business_key
     OR NEW.venue_id IS DISTINCT FROM OLD.venue_id OR NEW.kind IS DISTINCT FROM OLD.kind
     OR NEW.prepared IS DISTINCT FROM OLD.prepared OR NEW.digest IS DISTINCT FROM OLD.digest
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.builder_fee_bases IS DISTINCT FROM OLD.builder_fee_bases OR NEW.guard IS DISTINCT FROM OLD.guard
     OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
     OR (NEW.leader_part IS DISTINCT FROM OLD.leader_part AND OLD.leader_part_state IS DISTINCT FROM 'to_check')
     OR (NEW.leader_part_state IS DISTINCT FROM OLD.leader_part_state
         AND (OLD.leader_part_state IS NULL OR OLD.leader_part_state NOT IN ('to_report', 'to_check') OR NEW.leader_part_state IS NULL))
     OR (OLD.signature IS NOT NULL AND (NEW.signature IS DISTINCT FROM OLD.signature OR NEW.signed_at IS DISTINCT FROM OLD.signed_at)) THEN
    RAISE EXCEPTION 'trade.user_venue_actions: only the first signature and the latest answer may be written.' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END;
$$;
