-- The newest final block at which an order was proven to be over for good. An order can be taken out in a way that leaves no trace among
-- the events we read, so this is what we know of it when no node can be asked.
ALTER TABLE onchain_desk.plans ADD COLUMN over_at bigint;
-- The last block in which the account agreed to the same order once more. What was proven before that no longer counts.
ALTER TABLE onchain_desk.plans ADD COLUMN made_again bigint;
