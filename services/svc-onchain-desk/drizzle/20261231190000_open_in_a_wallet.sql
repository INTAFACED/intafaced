-- The transaction that places it was put in front of a wallet, so it can go into the network at any time until the order's own is over, whatever that page
-- says of it later. Nobody goes on with such an order in another place. `open_at`: the number that the wallet was asked to give it, where the page knew it.
ALTER TABLE onchain_desk.begun ADD COLUMN open boolean NOT NULL DEFAULT false, ADD COLUMN open_at bigint;
-- Of those from before this nobody wrote it down.
UPDATE onchain_desk.begun SET open = true WHERE kind IN ('repeat', 'stop') AND NOT away;
