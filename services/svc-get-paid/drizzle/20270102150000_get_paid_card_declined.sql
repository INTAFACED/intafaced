-- When the payments service said that this payment with a card won't be made: the owner of a shared card said no, or whoever pays was frozen before it was signed.
-- Its number can still be used until its time is over, so the sale is kept for it until then. But nobody is told any more that somebody is paying.
ALTER TABLE get_paid.payments ADD COLUMN declined_at timestamptz CHECK (declined_at IS NULL OR wallet_card);
