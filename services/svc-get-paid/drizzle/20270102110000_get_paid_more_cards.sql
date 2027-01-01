-- Which of somebody's cards a sale is paid with, where it isn't the everyday one. One for one purchase never holds two sales.
ALTER TABLE get_paid.payments ADD COLUMN card text CHECK (card ~ '^0x[0-9a-f]{64}$');
ALTER TABLE get_paid.payments ADD CONSTRAINT card_is_a_wallet_card CHECK (card IS NULL OR wallet_card);
CREATE INDEX payments_by_card ON get_paid.payments (card) WHERE card IS NOT NULL;
