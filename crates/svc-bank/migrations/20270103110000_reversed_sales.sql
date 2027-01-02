-- A sale that the partner takes back after the shop was paid. What the shop hadn't given back of it by then is gone, on the day that happened. Everything that
-- adds up a shop's sales reads `till_lines`, so a sale is counted, given back and reversed in one place.
ALTER TABLE bank.till_sales ADD COLUMN reversed_day integer;
ALTER TABLE bank.till_sales ADD CONSTRAINT till_sales_reversed_day FOREIGN KEY (user_id, reversed_day) REFERENCES bank.till_days(user_id, no);
COMMENT ON COLUMN bank.till_sales.reversed_day IS 'the closed day its reversal is on, which that never leaves. The day it was sold on stays as it was closed';
ALTER TABLE bank.till_days ADD COLUMN reversed bigint NOT NULL DEFAULT 0;
COMMENT ON COLUMN bank.till_days.reversed IS 'what the partner took back of sales, of this day or an earlier one';

-- Payments from Spending that came back before this was written down with them.
UPDATE bank.shop_payments s SET came_ms = coalesce((SELECT max(m.moved_at_ms) FROM bank.partner_moves m WHERE m.key = 'dated-bill:' || o.id || ':return'), o.arrived_ms)
  FROM bank.bank_orders o WHERE o.plan = s.plan AND s.came_ms IS NULL AND NOT o.wallet AND o.stage = 'returned' AND o.arrived_ms IS NOT NULL;

CREATE VIEW bank.till_reversals AS
  SELECT t.user_id, t.id AS sale, t.receipt, p.came_ms AS at_ms, (t.minor - coalesce((SELECT sum(r.minor) FROM bank.till_refunds r
      WHERE r.user_id = t.user_id AND r.sale = t.id AND r.gave_ms IS NOT NULL), 0))::bigint AS minor, t.reversed_day AS day
  FROM bank.till_sales t JOIN bank.shop_payments p ON p.code = t.code JOIN bank.bank_orders o ON o.plan = p.plan AND o.id::text = t.receipt
  WHERE t.arrived_ms IS NOT NULL AND p.came_ms IS NOT NULL;
COMMENT ON VIEW bank.till_reversals IS 'sales that the partner took back, with what the shop hadn''t given back of them. Only read from here';

CREATE VIEW bank.till_lines AS
  SELECT user_id, 'sale'::text AS kind, id, id AS sale, receipt AS ref, minor, made_ms, arrived_ms AS at_ms, staff, day FROM bank.till_sales
    WHERE arrived_ms IS NOT NULL
  UNION ALL
  SELECT user_id, CASE WHEN new_guest THEN 'guest' ELSE 'back' END, id, sale, ref::text, minor, made_ms, gave_ms, staff, day FROM bank.till_refunds
    WHERE gave_ms IS NOT NULL
  UNION ALL
  SELECT user_id, 'reversed', sale, sale, receipt, minor, at_ms, at_ms, NULL::uuid, day FROM bank.till_reversals WHERE minor > 0;
COMMENT ON VIEW bank.till_lines IS 'everything that came to a shop and went from it again, each once: its book, its total, its days and its file add up these. Only read from here';

-- Of the partner's statement: reversals that our own books take over within the next minutes. That is no difference yet.
ALTER TABLE bank.shop_days ADD COLUMN waiting bigint NOT NULL DEFAULT 0 CHECK (waiting >= 0);
