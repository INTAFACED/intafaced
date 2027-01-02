-- Where the guest's dollars went straight to the partner, it sends them back itself, and this is the transaction that it names for it. They count as given back
-- once the network shows them.
ALTER TABLE bank.shop_refunds ADD COLUMN came text CHECK (came ~ '^0x[0-9a-f]{64}$');
