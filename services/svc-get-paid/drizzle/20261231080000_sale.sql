-- One sale at a till: paid once, by whoever is there, within minutes. `shop` is the name over the door, where it isn't the seller's own.
ALTER TABLE get_paid.offers ADD COLUMN shop text;
ALTER TABLE get_paid.offers DROP CONSTRAINT offers_kind_check;
ALTER TABLE get_paid.offers ADD CONSTRAINT offers_kind_check CHECK (kind IN ('once', 'invoice', 'member', 'sale'));
ALTER TABLE get_paid.offers ADD CONSTRAINT offers_sale_ends CHECK (kind <> 'sale' OR due_at IS NOT NULL);
