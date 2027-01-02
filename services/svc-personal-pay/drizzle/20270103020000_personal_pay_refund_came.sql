-- Of a payment that went straight to a partner, only the partner gives something back, and it names the transaction. Null: it comes out of our contract.
ALTER TABLE personal_pay.spend_refunds ADD COLUMN came_tx text CHECK (came_tx ~ '^0x[0-9a-f]{64}$');
CREATE INDEX spend_refunds_came ON personal_pay.spend_refunds (came_tx) WHERE came_tx IS NOT NULL;
COMMENT ON COLUMN personal_pay.spend_refunds.came_tx IS 'the partner''s word. It counts once the network shows there exactly this much, to the wallet that paid';
