-- A shop's payment always ends as paid, not paid or money back, also when the partner's answer got lost.
ALTER TABLE bank.shop_payments
  ADD COLUMN head bigint,
  ADD COLUMN sent_day text,
  ADD COLUMN unsure_ms bigint,
  ADD COLUMN late_ms bigint,
  ADD COLUMN elsewhere_ms bigint,
  ADD COLUMN back_ms bigint CHECK (back_ms IS NULL OR elsewhere_ms IS NOT NULL);
ALTER TABLE bank.shop_refunds ADD COLUMN asked_day text;
CREATE INDEX shop_payments_unsure ON bank.shop_payments(unsure_ms) WHERE unsure_ms IS NOT NULL;
COMMENT ON COLUMN bank.shop_payments.head IS 'how many payments the partner had before this one was sent: with fewer than that it has lost some, and nothing is sent again';
COMMENT ON COLUMN bank.shop_payments.unsure_ms IS 'when it was sent and no answer came';
COMMENT ON COLUMN bank.shop_payments.late_ms IS 'when we heard that it did go through, after the customer had been told to pay another way: they can still say that they did';
COMMENT ON COLUMN bank.shop_payments.elsewhere_ms IS 'the customer stood there without an answer and paid another way, so if this one went through too they get it back';
COMMENT ON COLUMN bank.shop_payments.sent_day IS 'the day at the partner when it went there: some partners know a number only together with its day';
COMMENT ON COLUMN bank.shop_refunds.asked_day IS 'the same for a refund, and that it has been asked for';
