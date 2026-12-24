-- trade.order_desk · which one process prepares and signs orders (src/venue/order-desk.ts)
--
-- One row. `turn` goes up each time another process takes the desk, and every order is stored and signed under a lock on it
-- (FOR KEY SHARE), so a process that lost the desk can store and sign none. `turn` is the key for that reason: moving it waits for
-- the orders being signed at that moment, while `seen_at`, which the process at the desk renews twice a second, waits for nobody.
CREATE TABLE IF NOT EXISTS trade.order_desk (
  turn bigint PRIMARY KEY,
  seen_at timestamptz,
  one boolean NOT NULL DEFAULT true UNIQUE CHECK (one)
);
INSERT INTO trade.order_desk (turn) VALUES (0) ON CONFLICT DO NOTHING;
-- Which turn signed it. Turns never go back, so two processes that signed side by side would show here.
ALTER TABLE trade.user_venue_actions ADD COLUMN IF NOT EXISTS signed_turn bigint;
