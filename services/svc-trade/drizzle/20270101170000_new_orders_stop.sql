-- Nobody opens anything new while one of these stands. `source`: who stopped it, the console through the public door or whoever runs the host; each takes back
-- only its own. Closing, taking an order back and moving money out go on (src/venue/new-orders-stop.ts).
CREATE TABLE IF NOT EXISTS trade.new_orders_stops (
  source text PRIMARY KEY CHECK (source IN ('console', 'host')),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  since timestamptz NOT NULL DEFAULT now()
);
