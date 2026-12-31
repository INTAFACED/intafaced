-- intafaced:destructive no row and no column goes: one more kind of payment is allowed, so the rule that names them is written anew
-- Somebody pays from an exchange: it can't sign, it can only send. So their browser makes a wallet for this one purchase and signs with it before
-- there is any money in it. `by_address`: it was made that way.
ALTER TABLE get_paid.members ADD COLUMN by_address boolean NOT NULL DEFAULT false;
-- When there was enough at that address for the first payment. Until then it is no purchase, and its seller doesn't see it.
ALTER TABLE get_paid.members ADD COLUMN funded_at timestamptz;
-- Signed for an address that the money hasn't come to yet. Until it has, nothing of it is sent, and it keeps nobody else from paying.
ALTER TABLE get_paid.payments ADD COLUMN waits boolean NOT NULL DEFAULT false;
CREATE INDEX payments_waits ON get_paid.payments (looked_at) WHERE waits AND n = 1 AND outcome IS NULL;
-- `rest`: what is left at such an address goes on to wherever its owner says.
ALTER TABLE get_paid.payments DROP CONSTRAINT payments_kind_check;
ALTER TABLE get_paid.payments ADD CONSTRAINT payments_kind_check CHECK (kind IN ('pay', 'back', 'rest'));
