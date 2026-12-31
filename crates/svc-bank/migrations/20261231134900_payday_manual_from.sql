-- Changing an older cap to a new plan keeps the earnings history.
-- Only manual payments made under the new plan come off that plan's first payday.
ALTER TABLE bank.pay_yourself_rules ADD COLUMN manual_from timestamptz;
