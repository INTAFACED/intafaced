-- A manager runs the till while the owner is away. Who may do what stands in one list in the code. A word here that the code doesn't know is nobody.
ALTER TABLE bank.till_staff ADD COLUMN role text NOT NULL DEFAULT 'cashier' CHECK (role IN ('cashier', 'manager'));

-- From which accounts somebody has worked, so that what they sold before stays theirs under a new link too.
CREATE TABLE bank.till_worked (
  staff uuid NOT NULL REFERENCES bank.till_staff(id),
  worker text NOT NULL,
  PRIMARY KEY (staff, worker)
);
CREATE INDEX till_worked_worker ON bank.till_worked(worker);
INSERT INTO bank.till_worked(staff, worker) SELECT DISTINCT staff, user_id FROM bank.till_shifts;

ALTER TABLE bank.till_refund_asks ADD COLUMN no_staff uuid REFERENCES bank.till_staff(id);
COMMENT ON COLUMN bank.till_refund_asks.no_staff IS 'the manager who said no. Null beside a no: the owner';
ALTER TABLE bank.till_days ADD COLUMN staff uuid REFERENCES bank.till_staff(id);
COMMENT ON COLUMN bank.till_days.staff IS 'the manager who closed it. Null: the owner';
ALTER TABLE bank.shop_refunds ADD COLUMN staff uuid REFERENCES bank.till_staff(id);
COMMENT ON COLUMN bank.shop_refunds.staff IS 'the manager who gave it back. Null: the owner';

-- Dollars go back from the owner's own wallet, so nobody else ever gave them.
CREATE OR REPLACE VIEW bank.till_refunds AS
  SELECT user_id, id, sale, ref, minor, made_ms, refused_ms, gave_ms, new_guest, day, back_ms, staff FROM bank.shop_refunds
  UNION ALL
  SELECT user_id, id, sale, id, minor, made_ms, NULL, gave_ms, false, day, gave_ms, NULL::uuid FROM bank.till_backs;

-- Who asked for one refund. It has the number of the ask, or it is the first that went back of that sale after somebody asked.
CREATE FUNCTION bank.refund_asked_by(shop text, sold uuid, refund uuid, at bigint) RETURNS text LANGUAGE sql STABLE AS $$
  SELECT w.name FROM bank.till_refund_asks a JOIN bank.till_staff w ON w.id = a.staff
  WHERE a.user_id = shop AND a.sale = sold AND (a.id = refund OR a.no_ms IS NULL AND a.asked_ms <= at
    AND NOT EXISTS (SELECT 1 FROM bank.till_refunds r WHERE r.user_id = shop AND r.sale = sold AND r.id <> refund AND NOT r.new_guest
      AND r.refused_ms IS NULL AND r.made_ms >= a.asked_ms AND r.made_ms <= at)
    AND NOT EXISTS (SELECT 1 FROM bank.till_cash c WHERE c.user_id = shop AND c.sale = sold AND c.id <> refund AND c.kind = 'back'
      AND c.at_ms >= a.asked_ms AND c.at_ms <= at))
  ORDER BY a.id = refund DESC, a.asked_ms DESC LIMIT 1
$$;
