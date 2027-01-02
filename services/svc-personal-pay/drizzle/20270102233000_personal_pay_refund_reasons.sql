-- What a refund is given back for, by the number of whoever asks. Null: they didn't say, or it was handed straight to the contract.
ALTER TABLE personal_pay.spend_refunds ADD COLUMN reason uuid;
COMMENT ON COLUMN personal_pay.spend_refunds.reason IS 'for one reason something comes back once, whatever id it is tried under';
CREATE UNIQUE INDEX spend_refunds_reason ON personal_pay.spend_refunds (spend, reason) WHERE reason IS NOT NULL AND outcome IS DISTINCT FROM 'missed';
-- The next one may go while the one before it is seen and not final yet. Each has its own `before`, which its number follows from, so two that could both go
-- still can't be signed for the same number.
DROP INDEX personal_pay.spend_refunds_one;
CREATE UNIQUE INDEX spend_refunds_one ON personal_pay.spend_refunds (spend, before) WHERE outcome IS NULL;
