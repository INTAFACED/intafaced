-- It fell due while whoever pays had frozen everything, so it isn't sent by itself any more. A new yes to the same number clears it. What was signed first
-- stays written down, because the token would still take it.
ALTER TABLE get_paid.payments ADD COLUMN skipped_at timestamptz;
