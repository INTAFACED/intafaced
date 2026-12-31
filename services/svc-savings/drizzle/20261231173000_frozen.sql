-- A move that didn't happen because its owner froze their account says so.
ALTER TABLE savings.moves DROP CONSTRAINT moves_over_check;
ALTER TABLE savings.moves ADD CONSTRAINT moves_over_check CHECK (over IN ('pool_short', 'ran_out', 'wallet_off', 'frozen'));
