-- It goes into its person's own protected account, as whoever keeps the wallets had looked up when it was signed. So this much, to this address and no
-- longer, counts for no limit.
ALTER TABLE money.signatures ADD COLUMN stays_theirs boolean NOT NULL DEFAULT false;
