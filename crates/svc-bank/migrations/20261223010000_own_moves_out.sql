-- A move between a person's Spending and their own wallet now has a direction: in (on to the trading account) or
-- out (a withdrawal that ends in the wallet, so it never has a deposit).
ALTER TABLE bank.own_moves DROP CONSTRAINT own_moves_direction_ck;
ALTER TABLE bank.own_moves ADD CONSTRAINT own_moves_direction_ck CHECK (direction IN ('in', 'out'));
ALTER TABLE bank.own_moves ADD CONSTRAINT own_moves_out_no_deposit_ck CHECK (direction = 'in' OR deposit_tx IS NULL);
