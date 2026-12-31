ALTER TABLE bank.pay_yourself_rules
  ADD COLUMN earnings text NOT NULL DEFAULT 'legacy'
    CHECK (earnings IN ('legacy', 'fixed', 'share', 'paused')),
  ADD COLUMN counted_from timestamptz,
  ADD COLUMN earning_owner text,
  ADD COLUMN rewarded_high numeric NOT NULL DEFAULT 0 CHECK (rewarded_high >= 0);
COMMENT ON COLUMN bank.pay_yourself_rules.rewarded_high IS 'money: a POLICY watermark of net earnings already represented by an instruction, not money held';
