-- Up to how much somebody's recipient is known. Only a bill that its owner was told of, and that then waited its day, says so.
ALTER TABLE bank.dated_bills
  ADD COLUMN IF NOT EXISTS rang boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS waited boolean NOT NULL DEFAULT false;
-- Whoever was paid before this was written down stays known, up to the largest of those bills.
UPDATE bank.dated_bills SET waited = true WHERE stage = 'paid' AND sent_at IS NOT NULL;
-- Of those on their way the owner was told where they are more than goes to somebody new at once.
UPDATE bank.dated_bills SET rang = true WHERE told AND sent_at IS NULL AND stage IN ('waiting', 'reserved') AND amount > 1000;
COMMENT ON COLUMN bank.dated_bills.rang IS 'its owner was told of it, with a day to stop it';
COMMENT ON COLUMN bank.dated_bills.waited IS 'it left after that day: its recipient is known up to its amount and a tenth more (new_payee.rs)';
