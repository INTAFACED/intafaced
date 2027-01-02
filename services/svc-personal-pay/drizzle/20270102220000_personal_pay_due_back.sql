-- What somebody gave back of a payment with a shared card lies in the contract of these cards until one call sends it on to the card's owner. True until
-- that is so for good.
ALTER TABLE personal_pay.spend_refunds ADD COLUMN due_back boolean NOT NULL DEFAULT false;
CREATE INDEX spend_refunds_due_back ON personal_pay.spend_refunds (sent_at NULLS FIRST) WHERE due_back;
