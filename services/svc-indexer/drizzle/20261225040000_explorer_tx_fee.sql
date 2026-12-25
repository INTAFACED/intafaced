-- svc-indexer · what each transaction cost its sender, all of it
--
-- Gas times its price is not all on a network of the OP kind, which takes a fee for writing to the main chain on top, and older rows never kept that.
-- Such a network opens each of its blocks with a transaction from the address below. So only where none of those is stored is the fee of an older row
-- known, and everywhere else it stays blank.

ALTER TABLE "indexer"."explorer_txs" ADD COLUMN IF NOT EXISTS "fee_wei" numeric(78,0) CONSTRAINT "explorer_txs_fee_ck" CHECK ("fee_wei" >= 0);

UPDATE "indexer"."explorer_txs" AS t
SET "fee_wei" = t."gas_consumed" * t."gas_price_wei"
WHERE t."fee_wei" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "indexer"."explorer_txs" AS s
    WHERE s."chain_id" = t."chain_id" AND s."from_address" = '0xdeaddeaddeaddeaddeaddeaddeaddeaddead0001'
  );
