-- When a raise that waits was asked for. It can wait longer than a day, so that is no longer a day before it begins. Empty: it is.
ALTER TABLE money.payers ADD COLUMN IF NOT EXISTS next_asked timestamptz;
