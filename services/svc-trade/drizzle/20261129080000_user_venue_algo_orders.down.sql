-- Reverses 20261129080000_user_venue_algo_orders.sql.
DROP TRIGGER IF EXISTS user_venue_algo_orders_once_trg ON trade.user_venue_algo_orders;
DROP FUNCTION IF EXISTS trade.user_venue_algo_orders_once();
DROP TABLE IF EXISTS trade.user_venue_algo_orders;
