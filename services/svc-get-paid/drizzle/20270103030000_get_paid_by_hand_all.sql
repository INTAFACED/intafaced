-- Every wallet that a link, a sale or a shop here was ever paid into is read for transfers by hand, and each transfer finds what it may have been for.
-- Both look at all offers, however old, so they go by these and never through the whole table.
CREATE INDEX offers_to_wallet ON get_paid.offers (to_wallet);
CREATE INDEX offers_owner_wallet ON get_paid.offers (owner, to_wallet, created_at DESC);
CREATE INDEX offers_links ON get_paid.offers (owner, to_wallet, created_at) WHERE kind <> 'sale';
CREATE INDEX loose_units ON get_paid.loose (to_wallet, units, at DESC);
