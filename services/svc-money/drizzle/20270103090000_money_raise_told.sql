-- A raise that waits belongs to the notice of it: since when its owner has been told, and whether it has its second day already.
ALTER TABLE money.payers ADD COLUMN IF NOT EXISTS next_told timestamptz;
ALTER TABLE money.payers ADD COLUMN IF NOT EXISTS next_second boolean NOT NULL DEFAULT false;
-- Those that wait already, as far as their owner was told.
UPDATE money.payers p SET next_told = n.told_at FROM money.notices n
WHERE n.user_id = p.user_id AND n.kind = 'higher_limit' AND n.told_at IS NOT NULL
  AND date_trunc('milliseconds', n.holds_from) = date_trunc('milliseconds', p.next_from);
UPDATE money.payers SET next_second = true WHERE next_from > COALESCE(next_asked, next_from) + interval '36 hours';
