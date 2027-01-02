-- A shop gives a tenth of a new guest's first bill: half of it goes back to the guest, and half is ours. It is taken once, when the sale can't be
-- given back any more, on what the shop has really kept. Until then nothing moves.
CREATE TABLE bank.till_offers (
  user_id text PRIMARY KEY REFERENCES bank.till_shops(user_id),
  is_on boolean NOT NULL,
  from_min integer NOT NULL CHECK (from_min BETWEEN 0 AND 1439),
  to_min integer NOT NULL CHECK (to_min BETWEEN 0 AND 1439),
  zone integer NOT NULL CHECK (zone IN (420, 480, 540)),
  most bigint NOT NULL CHECK (most > 0)
);
COMMENT ON COLUMN bank.till_offers.from_min IS 'minutes after midnight at the shop. The same as to_min: all day';
COMMENT ON COLUMN bank.till_offers.zone IS 'minutes ahead of UTC of the one of Indonesia''s three times that the shop lives by';
COMMENT ON COLUMN bank.till_offers.most IS 'whole rupiah that new guests may cost the shop within any seven days';

-- One row for a guest and a shop, for good. A payment that went nowhere makes room for the next one.
CREATE TABLE bank.till_firsts (
  user_id text NOT NULL,
  guest text NOT NULL,
  plan uuid NOT NULL UNIQUE REFERENCES bank.shop_payments(plan),
  sale uuid NOT NULL,
  made_ms bigint NOT NULL,
  retry_ms bigint NOT NULL,
  done_ms bigint,
  PRIMARY KEY (user_id, guest),
  FOREIGN KEY (user_id, sale) REFERENCES bank.till_sales(user_id, id),
  CHECK (user_id <> guest)
);
CREATE INDEX till_firsts_open ON bank.till_firsts(retry_ms) WHERE done_ms IS NULL;
COMMENT ON COLUMN bank.till_firsts.done_ms IS 'when the seven days were over and it was taken, or nothing was left to take';

-- Everybody who ever began a shift at a shop is no new guest there, also after they are gone.
CREATE TABLE bank.till_hands (
  user_id text NOT NULL REFERENCES bank.till_shops(user_id),
  worker text NOT NULL,
  PRIMARY KEY (user_id, worker)
);
INSERT INTO bank.till_hands(user_id, worker)
  SELECT DISTINCT s.user_id, x.user_id FROM bank.till_shifts x JOIN bank.till_staff s ON s.id = x.staff;

ALTER TABLE bank.shop_refunds ADD COLUMN new_guest boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX shop_refunds_new_guest ON bank.shop_refunds(paid) WHERE new_guest;
COMMENT ON COLUMN bank.shop_refunds.new_guest IS 'the shop''s tenth for a new guest: `minor` is all of it, and `cents` the guest''s half';
ALTER TABLE bank.till_days ADD COLUMN guests bigint NOT NULL DEFAULT 0;
CREATE INDEX till_sales_code ON bank.till_sales(code) WHERE code IS NOT NULL;

-- A tenth, rounded down for the shop.
CREATE FUNCTION bank.new_guest_cost(kept bigint) RETURNS bigint LANGUAGE sql IMMUTABLE AS $$ SELECT kept / 10 $$;
-- The guest's half of it in cents, at the price they paid for the whole bill, rounded down.
CREATE FUNCTION bank.new_guest_cents(price bigint, minor bigint, cost bigint) RETURNS bigint LANGUAGE sql IMMUTABLE AS
  $$ SELECT div(price::numeric * (cost - cost / 2), minor)::bigint $$;

-- What each new guest costs as things stand now. Where nothing would come back to the guest, the shop pays nothing either.
-- `refused_ms`: the partner didn't take it. The shop still owes it, and the guest has nothing yet.
CREATE VIEW bank.new_guests AS
SELECT f.user_id, f.guest, f.plan, f.sale, f.made_ms, f.done_ms, o.id AS paid, o.stage,
  coalesce(t.arrived_ms, o.arrived_ms) AS arrived_ms, t.receipt, t.minor, n.gave_ms, n.back_ms, n.refused_ms,
  CASE WHEN c.cents > 0 THEN c.cost ELSE 0 END AS cost, c.cents
FROM bank.till_firsts f
  JOIN bank.till_sales t ON t.user_id = f.user_id AND t.id = f.sale
  JOIN bank.shop_payments s ON s.plan = f.plan
  JOIN bank.bank_plans p ON p.id = f.plan
  JOIN bank.bank_orders o ON o.plan = f.plan
  LEFT JOIN bank.shop_refunds n ON n.paid = o.id AND n.new_guest
  CROSS JOIN LATERAL (SELECT coalesce(sum(r.minor), 0)::bigint AS minor FROM bank.shop_refunds r
    WHERE r.paid = o.id AND NOT r.new_guest AND r.gave_ms IS NOT NULL) gone
  CROSS JOIN LATERAL (SELECT CASE WHEN o.stage IN ('cancelled', 'returned', 'stopped') OR s.elsewhere_ms IS NOT NULL
    THEN 0 ELSE bank.new_guest_cost(t.minor - gone.minor) END AS cost) k
  CROSS JOIN LATERAL (SELECT k.cost, bank.new_guest_cents(p.debit - s.ours, t.minor, k.cost) AS cents) c;
