-- A rule keeps its original Friday while the next pass serves other people.
ALTER TABLE bank.pay_yourself_rules ADD COLUMN retry_at timestamptz;
