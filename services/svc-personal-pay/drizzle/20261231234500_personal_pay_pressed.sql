-- When whoever pays began to confirm it: noted right before their wallet is asked. Without it nobody was asked for a signature, so nothing can come in of it,
-- and it stands in no list. One from before this column was only looked at, or its own browser still has it.
ALTER TABLE personal_pay.payments ADD COLUMN pressed_at timestamptz;
ALTER TABLE personal_pay.repeats ADD COLUMN pressed_at timestamptz;
ALTER TABLE personal_pay.links ADD COLUMN pressed_at timestamptz;
