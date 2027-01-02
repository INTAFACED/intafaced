-- intafaced:destructive Every payment still has its bill, by a column that leaves out only the ones from a wallet.
-- A shop paid straight from somebody's own wallet. Spending has no part in it, so such a payment has no bill there: everything that counts Spending reads
-- the bills and never sees it, and the till, its days, the new guests and the refunds read the payment as they read any other.
ALTER TABLE bank.bank_orders ADD COLUMN wallet boolean NOT NULL DEFAULT false;
ALTER TABLE bank.bank_orders DROP CONSTRAINT bank_orders_id_fkey;
ALTER TABLE bank.bank_orders ADD COLUMN bill uuid GENERATED ALWAYS AS (CASE WHEN wallet THEN NULL ELSE id END) STORED REFERENCES bank.dated_bills(id);
COMMENT ON COLUMN bank.bank_orders.bill IS 'every payment from Spending still has its bill';
ALTER TABLE bank.shop_payments ADD COLUMN offer text;
COMMENT ON COLUMN bank.shop_payments.offer IS 'word for word what svc-personal-pay was asked to offer them, so that a second try asks for the same';
