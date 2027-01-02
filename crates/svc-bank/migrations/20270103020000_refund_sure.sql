-- intafaced:destructive One index, replaced by the one below, which holds every row of it and more.
-- Dollars that go back to a wallet lie in a block that the network can still take away. Until it can't, the refund is looked at again and, if its block is
-- gone, made anew. What came before today did so long ago.
ALTER TABLE bank.shop_refunds ADD COLUMN sure_ms bigint CHECK (sure_ms IS NULL OR back_ms IS NOT NULL);
UPDATE bank.shop_refunds SET sure_ms = back_ms WHERE back_ms IS NOT NULL;
CREATE INDEX shop_refunds_unsure ON bank.shop_refunds(retry_ms) WHERE refused_ms IS NULL AND sure_ms IS NULL;
DROP INDEX bank.shop_refunds_open;
COMMENT ON COLUMN bank.shop_refunds.sure_ms IS 'from then on nothing can take it away from them again';
