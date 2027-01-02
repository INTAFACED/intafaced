-- The day in which an owner can stop a bill runs from when they could hear of it. Only svc-notify knows that, so it is asked before such a bill leaves.
ALTER TABLE bank.dated_bills
  ADD COLUMN IF NOT EXISTS notice text,
  ADD COLUMN IF NOT EXISTS wait_from timestamptz,
  ADD COLUMN IF NOT EXISTS heard_at timestamptz,
  ADD COLUMN IF NOT EXISTS second boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sure boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sure_at timestamptz;
-- Those whose owner was told already go as they were told.
UPDATE bank.dated_bills SET sure = true WHERE rang;
COMMENT ON COLUMN bank.dated_bills.notice IS 'the key of the notice its owner was told with';
COMMENT ON COLUMN bank.dated_bills.wait_from IS 'its day runs from here instead of from when it was set up';
COMMENT ON COLUMN bank.dated_bills.heard_at IS 'its owner could hear of it only from then on, and was told the later time';
COMMENT ON COLUMN bank.dated_bills.second IS 'it has its second day: a device or an address of its owner went just before';
COMMENT ON COLUMN bank.dated_bills.sure IS 'svc-notify said that its owner had their day';
COMMENT ON COLUMN bank.dated_bills.sure_at IS 'when it said so: from then on it has its time to leave';
