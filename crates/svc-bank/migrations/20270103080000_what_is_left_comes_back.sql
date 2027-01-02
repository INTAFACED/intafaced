-- A payment that comes back whole after the shop had given a part of it back: only what is left comes back. So each side's parts of it end at nothing.
-- `returned` takes back what is left of the payment itself, and `returned_guest` what the shop had given for a new guest.
CREATE OR REPLACE VIEW bank.shop_parts AS
WITH sold AS (
  SELECT o.id AS paid, o.stage, coalesce(o.arrived_ms, o.due_ms) AS at_ms, s.back_ms, p.debit, p.minor, s.ours,
    coalesce((SELECT max(m.moved_at_ms) FROM bank.partner_moves m WHERE m.key = 'dated-bill:' || o.id || ':return'), o.arrived_ms, o.due_ms) AS returned_ms
  FROM bank.shop_payments s JOIN bank.bank_plans p ON p.id = s.plan JOIN bank.bank_orders o ON o.plan = s.plan
  WHERE o.stage = 'arrived' OR (o.stage = 'returned' AND o.arrived_ms IS NOT NULL)
), gone AS (
  SELECT r.*, sum(r.minor) OVER (PARTITION BY r.paid ORDER BY r.made_ms, r.ref)::bigint AS upto
  FROM bank.shop_refunds r WHERE NOT r.new_guest AND r.refused_ms IS NULL
), given AS (
  SELECT g.paid, g.ref, g.back_ms, -g.cents AS guest, CASE WHEN s.back_ms IS NULL THEN g.ours - g.cents ELSE -k.cents END AS partner,
    -g.ours AS ours, CASE WHEN s.back_ms IS NULL THEN 0 ELSE k.cents END AS asked, -g.minor AS shop
  FROM gone g JOIN sold s ON s.paid = g.paid
  CROSS JOIN LATERAL (SELECT (div((s.debit - s.ours)::numeric * g.upto, s.minor)
    - div((s.debit - s.ours)::numeric * (g.upto - g.minor), s.minor))::bigint AS cents) k
)
SELECT paid, 'sale'::text AS what, paid AS ref, at_ms, debit AS guest, debit - ours AS partner, ours, 0::bigint AS asked,
    minor AS shop, 0::bigint AS ours_minor, 0::bigint AS guest_minor FROM sold
UNION ALL
SELECT s.paid, 'returned', s.paid, s.returned_ms,
    CASE WHEN s.back_ms IS NULL THEN -s.debit ELSE 0 END - g.guest, s.ours - s.debit - g.partner,
    CASE WHEN s.back_ms IS NULL THEN -s.ours ELSE 0 END - g.ours,
    CASE WHEN s.back_ms IS NULL THEN 0 ELSE s.debit - s.ours END - g.asked, -s.minor - g.shop, 0, 0
  FROM sold s CROSS JOIN LATERAL (SELECT coalesce(sum(x.guest), 0)::bigint AS guest, coalesce(sum(x.partner), 0)::bigint AS partner,
      coalesce(sum(x.ours), 0)::bigint AS ours, coalesce(sum(x.asked), 0)::bigint AS asked, coalesce(sum(x.shop), 0)::bigint AS shop
    FROM given x WHERE x.paid = s.paid) g WHERE s.stage = 'returned'
UNION ALL
SELECT paid, 'elsewhere', paid, back_ms, -debit, 0, -ours, ours - debit, 0, 0, 0 FROM sold WHERE back_ms IS NOT NULL
UNION ALL
SELECT paid, 'refund', ref, back_ms, guest, partner, ours, asked, shop, 0, 0 FROM given WHERE back_ms IS NOT NULL
UNION ALL
SELECT r.paid, 'new_guest', r.ref, r.back_ms, -r.cents, -r.cents, 0, 0, -r.minor, r.ours, r.minor - r.ours
  FROM bank.shop_refunds r WHERE r.new_guest AND r.back_ms IS NOT NULL
UNION ALL
SELECT r.paid, 'returned_guest', r.paid, s.returned_ms, r.cents, r.cents, 0, 0, r.minor, -r.ours, r.ours - r.minor
  FROM bank.shop_refunds r JOIN sold s ON s.paid = r.paid WHERE r.new_guest AND r.back_ms IS NOT NULL AND s.stage = 'returned';

-- A refund that the partner has no answer about: somebody here says once, from the partner's own statement, whether it was given back.
ALTER TABLE bank.shop_alarms
  DROP CONSTRAINT shop_alarms_settled,
  ADD CONSTRAINT shop_alarms_settled CHECK ((settled_by IS NULL) = (settled_why IS NULL)
    AND (settled_by IS NULL OR (ended_ms IS NOT NULL AND kind IN ('paid_twice', 'partner_unpaid', 'refund_open'))));
