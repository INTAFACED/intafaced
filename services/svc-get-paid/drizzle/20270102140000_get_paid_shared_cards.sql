-- Whose dollars a sale was paid with, where whoever signed only holds the card: what goes back of it goes to that wallet. Null: to the one that signed.
ALTER TABLE get_paid.payments ADD COLUMN back_to text CHECK (back_to ~ '^0x[0-9a-f]{40}$');
ALTER TABLE get_paid.payments ADD CONSTRAINT back_to_is_a_cards CHECK (back_to IS NULL OR (card IS NOT NULL AND back_to <> from_wallet));
