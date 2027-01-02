-- When an order was ruled out, beside the block: whether its time was over by then decides which permission it left behind.
ALTER TABLE onchain_desk.invalidated ADD COLUMN block_time bigint;
UPDATE onchain_desk.invalidated i SET block_time = COALESCE(
  (SELECT c.block_time FROM onchain_desk.scan_checkpoints c WHERE c.block_number = i.block_number),
  (SELECT o.valid_to FROM onchain_desk.signed_orders o WHERE o.uid = i.uid), 0);
ALTER TABLE onchain_desk.invalidated ALTER COLUMN block_time SET NOT NULL;
