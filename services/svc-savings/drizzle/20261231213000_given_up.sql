-- A move that was handed to the network is over only once a final block says so. Until then it can be given up: it isn't sent again and is told as not
-- done, and what comes out next takes its number, so that of the two only one can happen.
ALTER TABLE savings.moves ADD COLUMN gave_up text CHECK (gave_up IN ('pool_short', 'ran_out', 'frozen'));
-- What has to come out at least. `units` is what is meant to, with what stays ready in the wallet.
ALTER TABLE savings.moves ADD COLUMN least numeric(38, 0) NOT NULL DEFAULT 0 CHECK (least >= 0);
-- What of its need comes out of savings.
ALTER TABLE savings.fills ADD COLUMN share numeric(38, 0) NOT NULL DEFAULT 0 CHECK (share >= 0);
-- How much of its move has to arrive before this payment and those that asked before it all have theirs.
ALTER TABLE savings.fills ADD COLUMN least numeric(38, 0) NOT NULL DEFAULT 0 CHECK (least >= 0);
-- The last time nobody could say that nothing of theirs is held. Whatever goes in by itself waits anew from then on.
ALTER TABLE savings.people ADD COLUMN held_at timestamptz;
-- The block it was decided by, and what had been promised to others out of the wallet then: from there on it shows whether they have paid.
ALTER TABLE savings.fills ADD COLUMN block bigint, ADD COLUMN laid numeric(38, 0);
