-- What is ours of every payment at a shop, and of the tenth a shop gives for a new guest. Our one book is svc-ledger: here stands what each payment
-- was made of, and what the ledger answered when our part was booked there.

ALTER TABLE bank.shop_refunds ADD COLUMN ours bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN bank.shop_refunds.ours IS
  'written with the refund itself. Of a refund: the cents of our part that go back with it. Of a new guest''s tenth: the whole rupiah of it that are ours';

-- Cents of our part that have gone back once so many cents of the whole have, so the last refund takes the last cent of it.
CREATE FUNCTION bank.ours_back(ours bigint, debit bigint, back bigint) RETURNS bigint LANGUAGE sql IMMUTABLE AS
  $$ SELECT div(ours::numeric * back, debit)::bigint $$;

UPDATE bank.shop_refunds r SET ours = n.ours FROM (
  SELECT f.ref, bank.ours_back(s.ours, p.debit, f.upto) - bank.ours_back(s.ours, p.debit, f.upto - f.cents) AS ours
  FROM (SELECT ref, paid, cents, sum(cents) OVER (PARTITION BY paid ORDER BY made_ms, ref)::bigint AS upto
      FROM bank.shop_refunds WHERE NOT new_guest AND refused_ms IS NULL) f
    JOIN bank.bank_orders o ON o.id = f.paid JOIN bank.bank_plans p ON p.id = o.plan JOIN bank.shop_payments s ON s.plan = o.plan
) n WHERE n.ref = r.ref;
UPDATE bank.shop_refunds SET ours = minor / 2 WHERE new_guest;
ALTER TABLE bank.shop_refunds ADD CONSTRAINT shop_refunds_ours CHECK (ours >= 0 AND CASE WHEN new_guest THEN ours = minor / 2 ELSE ours <= cents END);

-- What svc-ledger answered for each part of ours. It only grows, and a row stands here only after the ledger has booked it.
CREATE TABLE bank.shop_booked (
  what text NOT NULL,
  ref uuid NOT NULL,
  paid uuid NOT NULL REFERENCES bank.bank_orders(id),
  asset text NOT NULL CHECK (asset IN ('USDC', 'IDR')),
  units bigint NOT NULL CHECK (units <> 0),
  tx text NOT NULL,
  booked_ms bigint NOT NULL,
  PRIMARY KEY (what, ref)
);
CREATE INDEX shop_booked_of_payment ON bank.shop_booked(paid);
COMMENT ON COLUMN bank.shop_booked.units IS 'cents or whole rupiah, as the ledger says them back. Below zero: it went back';

-- Every move of one payment in the partner bank's book, by the payment's number.
CREATE INDEX partner_moves_of_payment ON bank.partner_moves (split_part(key, ':', 2)) WHERE starts_with(key, 'dated-bill:');

-- Each thing that happened to a payment, and who has what of it. Below zero: it went back. Cents: `guest` paid them, `partner` gets them for the
-- rupiah, `ours` is our part, and `asked` is what the shop still has to give back because its guest had paid another way. Whole rupiah: `shop` got
-- them, and of a new guest's tenth `ours_minor` is ours and `guest_minor` has paid for the guest's cents. Both lie at the partner.
CREATE VIEW bank.shop_parts AS
WITH sold AS (
  SELECT o.id AS paid, o.stage, coalesce(o.arrived_ms, o.due_ms) AS at_ms, s.back_ms, p.debit, p.minor, s.ours
  FROM bank.shop_payments s JOIN bank.bank_plans p ON p.id = s.plan JOIN bank.bank_orders o ON o.plan = s.plan
  WHERE o.stage = 'arrived' OR (o.stage = 'returned' AND o.arrived_ms IS NOT NULL)
), gone AS (
  SELECT r.*, sum(r.minor) OVER (PARTITION BY r.paid ORDER BY r.made_ms, r.ref)::bigint AS upto
  FROM bank.shop_refunds r WHERE NOT r.new_guest AND r.refused_ms IS NULL
)
SELECT paid, 'sale'::text AS what, paid AS ref, at_ms, debit AS guest, debit - ours AS partner, ours, 0::bigint AS asked,
    minor AS shop, 0::bigint AS ours_minor, 0::bigint AS guest_minor FROM sold
UNION ALL
SELECT s.paid, 'returned', s.paid, coalesce((SELECT max(m.moved_at_ms) FROM bank.partner_moves m WHERE m.key = 'dated-bill:' || s.paid || ':return'), s.at_ms),
    CASE WHEN s.back_ms IS NULL THEN -s.debit ELSE 0 END, s.ours - s.debit, CASE WHEN s.back_ms IS NULL THEN -s.ours ELSE 0 END,
    CASE WHEN s.back_ms IS NULL THEN 0 ELSE s.debit - s.ours END, -s.minor, 0, 0 FROM sold s WHERE s.stage = 'returned'
UNION ALL
SELECT paid, 'elsewhere', paid, back_ms, -debit, 0, -ours, ours - debit, 0, 0, 0 FROM sold WHERE back_ms IS NOT NULL
UNION ALL
SELECT g.paid, 'refund', g.ref, g.back_ms, -g.cents, CASE WHEN s.back_ms IS NULL THEN g.ours - g.cents ELSE -k.cents END,
    -g.ours, CASE WHEN s.back_ms IS NULL THEN 0 ELSE k.cents END, -g.minor, 0, 0
  FROM gone g JOIN sold s ON s.paid = g.paid
  CROSS JOIN LATERAL (SELECT (div((s.debit - s.ours)::numeric * g.upto, s.minor)
    - div((s.debit - s.ours)::numeric * (g.upto - g.minor), s.minor))::bigint AS cents) k
  WHERE g.back_ms IS NOT NULL
UNION ALL
SELECT r.paid, 'new_guest', r.ref, r.back_ms, -r.cents, -r.cents, 0, 0, -r.minor, r.ours, r.minor - r.ours
  FROM bank.shop_refunds r WHERE r.new_guest AND r.back_ms IS NOT NULL;

-- One payment added up: what the partner bank's book says came in and went back, less what each side has by the parts above and by the ledger.
-- Anything but zero is money that nobody can explain, and so is giving back more than came. `waits`: a step of it is still under way.
CREATE FUNCTION bank.shop_unexplained(only_these uuid[], younger_than bigint)
RETURNS TABLE (paid uuid, cents bigint, minor bigint, waits boolean) LANGUAGE sql STABLE AS $$
  SELECT t.id, (sign(o.off) * ceil(abs(o.off)))::bigint, a.ours_minor - l.minor,
    a.young OR EXISTS (SELECT 1 FROM bank.shop_refunds r WHERE r.paid = t.id AND r.refused_ms IS NULL AND r.back_ms IS NULL)
      OR EXISTS (SELECT 1 FROM bank.bank_orders b JOIN bank.shop_payments s ON s.plan = b.plan
        WHERE b.id = t.id AND s.elsewhere_ms IS NOT NULL AND s.back_ms IS NULL AND b.stage = 'arrived')
  FROM unnest(only_these) AS t(id)
  CROSS JOIN LATERAL (SELECT sum(x.partner) AS partner, sum(x.asked) AS asked, sum(x.ours_minor)::bigint AS ours_minor,
      bool_or(x.at_ms > younger_than AND (x.ours <> 0 OR x.ours_minor <> 0)
        AND NOT EXISTS (SELECT 1 FROM bank.shop_booked k WHERE k.what = x.what AND k.ref = x.ref)) AS young
    FROM bank.shop_parts x WHERE x.paid = t.id) a
  CROSS JOIN LATERAL (SELECT coalesce(sum(m.amount * 100 * (CASE WHEN m.to_user = 'partner:outbound-payments' THEN 1 ELSE 0 END
      - CASE WHEN m.from_user = 'partner:outbound-payments' THEN 1 ELSE 0 END)), 0) AS came
    FROM bank.partner_moves m WHERE starts_with(m.key, 'dated-bill:') AND split_part(m.key, ':', 2) = t.id::text AND m.asset = 'USDC') b
  CROSS JOIN LATERAL (SELECT coalesce(sum(k.units) FILTER (WHERE k.asset = 'USDC'), 0) AS cents,
      coalesce(sum(k.units) FILTER (WHERE k.asset = 'IDR'), 0)::bigint AS minor FROM bank.shop_booked k WHERE k.paid = t.id) l
  CROSS JOIN LATERAL (SELECT CASE WHEN b.came < 0 THEN b.came ELSE b.came - a.partner - a.asked - l.cents END AS off) o
  WHERE a.partner IS NOT NULL
$$;
