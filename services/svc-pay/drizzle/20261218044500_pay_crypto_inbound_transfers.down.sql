-- Reversal of the matching up migration. Both tables are copied from the chain and can be read from it again.
DROP TABLE IF EXISTS "pay"."crypto_deposit_scans";
DROP TABLE IF EXISTS "pay"."crypto_inbound_transfers";
