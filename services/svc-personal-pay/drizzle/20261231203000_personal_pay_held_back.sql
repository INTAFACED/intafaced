-- Due while whoever pays had frozen their account, so it didn't go. Its signature was dropped then, and only a new yes of theirs sends it. It stays written
-- down, so that nobody takes a late copy of the first signature for that yes.
ALTER TABLE personal_pay.payments ADD COLUMN held_at timestamptz;
ALTER TABLE personal_pay.links ADD COLUMN held_at timestamptz;
-- When whoever has the link signed for it. Empty for those from before: then it was when we last tried, or never.
ALTER TABLE personal_pay.links ADD COLUMN collect_at timestamptz;
-- Where svc-money had said yes to it before, it still keeps that money free. The new yes is asked for under the same question, so it isn't counted twice.
ALTER TABLE personal_pay.payments ADD COLUMN kept_no bigint;
