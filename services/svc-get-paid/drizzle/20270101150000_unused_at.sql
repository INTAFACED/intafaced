-- When the network last said that nobody had used this payment: the time of the block that it was read in. Nobody is judged as not having paid by a time
-- that nothing was read for. Empty: it wasn't read yet, or not since this line is here, and the next round does that.
ALTER TABLE get_paid.payments ADD COLUMN unused_at bigint;
