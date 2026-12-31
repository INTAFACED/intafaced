-- `was_sent`: we handed it to the network at least once. Whoever stops it afterwards is told that it can still arrive.
ALTER TABLE get_paid.payments ADD COLUMN was_sent boolean NOT NULL DEFAULT false;
-- Its time ran out while something of ours didn't work, though they had signed it, stood in the group and had the money. They keep the time, free.
ALTER TABLE get_paid.payments ADD COLUMN excused_at timestamptz;
