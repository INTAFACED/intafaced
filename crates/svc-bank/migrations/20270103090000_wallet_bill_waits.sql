-- intafaced:destructive The check of the stages is replaced by one that knows two more. No bill changes.
-- A bill out of somebody's own wallet that is too large to go to somebody new at once. A signature can't wait, so the bill does: its owner is told and
-- can stop it for a day, as with a bill from Spending, and only then one payment is signed for it. Nothing is set aside for it, so it has stages of its
-- own, and whatever counts Spending passes over it. `announced`: it waits, or may be paid now. `signed`: it was paid.
ALTER TABLE bank.dated_bills DROP CONSTRAINT dated_bills_stage_check,
  ADD CONSTRAINT dated_bills_stage_check CHECK (stage IN ('waiting','reserved','cancelling','paid','cancelled','announced','signed'));
CREATE TABLE bank.wallet_bills (
  id uuid PRIMARY KEY REFERENCES bank.dated_bills(id),
  payee uuid NOT NULL,
  minor bigint NOT NULL CHECK (minor > 0),
  reference text NOT NULL,
  invoice_due_day date,
  paid_by uuid UNIQUE
);
COMMENT ON COLUMN bank.wallet_bills.minor IS 'money: what the account gets, in the smallest unit there. What is paid after the day is exactly this';
COMMENT ON COLUMN bank.wallet_bills.paid_by IS 'its one payment. Another takes its place only once nothing of this one left';
