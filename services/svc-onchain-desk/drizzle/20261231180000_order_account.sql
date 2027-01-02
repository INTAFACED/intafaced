-- The order account that belongs to a wallet. It follows from the wallet's address and never changes. Kept from the first time the network said it, so that a
-- person still sees their orders when the network doesn't answer after a restart.
ALTER TABLE onchain_desk.wallet_owners ADD COLUMN account text;
