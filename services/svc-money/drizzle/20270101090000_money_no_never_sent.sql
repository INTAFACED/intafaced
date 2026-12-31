-- What a wallet signed itself counts until the network has taken its number: by it, or by the next one that is sent under it. Nobody can say it away.
ALTER TABLE money.sends DROP CONSTRAINT sends_once;
ALTER TABLE money.sends DROP COLUMN never_at;
ALTER TABLE money.sends DROP COLUMN try;
ALTER TABLE money.sends ADD CONSTRAINT sends_once UNIQUE NULLS NOT DISTINCT (wallet, number, pay_to, units);
