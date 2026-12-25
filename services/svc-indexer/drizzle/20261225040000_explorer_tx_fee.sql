-- svc-indexer · what each transaction cost its sender, all of it
--
-- Gas times its price is not all of it everywhere, and nothing stored says what an older row paid on top: Ethereum charges for blobs, and a network
-- of the OP kind for writing to the main chain. So older rows stay blank, but for one chain where neither can be: a local one that goes by the number
-- of Base's test network. Base takes no blobs, and the real one is known by the transaction from the address below, which opens each of its blocks.

ALTER TABLE "indexer"."explorer_txs" ADD COLUMN IF NOT EXISTS "fee_wei" numeric(78,0) CONSTRAINT "explorer_txs_fee_ck" CHECK ("fee_wei" >= 0);

UPDATE "indexer"."explorer_txs" AS t
SET "fee_wei" = t."gas_consumed" * t."gas_price_wei"
WHERE t."fee_wei" IS NULL
  AND t."chain_id" = 84532
  AND NOT EXISTS (
    SELECT 1 FROM "indexer"."explorer_txs" AS s
    WHERE s."chain_id" = t."chain_id" AND s."from_address" = '0xdeaddeaddeaddeaddeaddeaddeaddeaddead0001'
  );
