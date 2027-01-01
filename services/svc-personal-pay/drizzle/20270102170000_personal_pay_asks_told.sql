-- When its owner's phone was told of it. Empty while that is still to do, and after its time nobody is told any more.
ALTER TABLE personal_pay.spends ADD COLUMN ask_told_at timestamptz;
CREATE INDEX spends_asks_to_tell ON personal_pay.spends (ask_at) WHERE ask_at IS NOT NULL AND ask_told_at IS NULL;
