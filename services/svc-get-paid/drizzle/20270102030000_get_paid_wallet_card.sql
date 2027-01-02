-- These sales pay the seller's wallet via the shared contract. Their token authorization is
-- observed by its number, exactly as for someone who handed it in themselves.
ALTER TABLE get_paid.payments ADD COLUMN wallet_card boolean NOT NULL DEFAULT false;
ALTER TABLE get_paid.payments ADD CONSTRAINT wallet_card_sale CHECK (
  NOT wallet_card OR (how = 'wallet' AND kind = 'pay' AND signature IS NULL AND stop_signature IS NULL)
);
