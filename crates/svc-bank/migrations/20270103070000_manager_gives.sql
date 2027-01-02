-- What the managers of a shop may give back together without the owner: of one sale, and within 24 hours. Both are nothing until the owner sets them.
ALTER TABLE bank.till_shops
  ADD COLUMN most_refund bigint CHECK (most_refund > 0),
  ADD COLUMN most_day bigint CHECK (most_day >= most_refund),
  ADD CONSTRAINT till_shops_limits CHECK ((most_refund IS NULL) = (most_day IS NULL));

-- The owner hears at once of what no manager can answer, and later of the rest.
ALTER TABLE bank.till_refund_asks ADD COLUMN told_ms bigint;
UPDATE bank.till_refund_asks SET told_ms = asked_ms;
CREATE INDEX till_refund_asks_untold ON bank.till_refund_asks(asked_ms) WHERE told_ms IS NULL;
CREATE INDEX shop_refunds_by_managers ON bank.shop_refunds(user_id, made_ms) WHERE staff IS NOT NULL;
