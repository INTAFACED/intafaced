-- Reverses 20261219160000_user_venue_positions_opened.sql. The next read of each position writes a new time.
DROP TABLE IF EXISTS trade.user_venue_positions_opened;
