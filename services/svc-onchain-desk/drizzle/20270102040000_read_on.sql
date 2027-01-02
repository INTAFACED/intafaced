-- What was paid for, traded or ended after a block that was told late could be left out until now. So where there are orders, the chain is read once more from
-- the oldest block we kept. Everything goes by the chain's own numbers, so what is here already stays as it is.
UPDATE onchain_desk.scan_cursor c SET block_number = o.block_number, block_hash = o.block_hash, block_time = o.block_time
FROM (SELECT * FROM onchain_desk.scan_checkpoints ORDER BY block_number LIMIT 1) o
WHERE EXISTS (SELECT 1 FROM onchain_desk.plans) OR EXISTS (SELECT 1 FROM onchain_desk.schedules) OR EXISTS (SELECT 1 FROM onchain_desk.elsewhere);
UPDATE onchain_desk.schedules s SET revoked_block = NULL FROM onchain_desk.scan_cursor c WHERE s.revoked_block > c.block_number;
DELETE FROM onchain_desk.doubtful_blocks d USING onchain_desk.scan_cursor c WHERE d.block_number > c.block_number;
DELETE FROM onchain_desk.scan_checkpoints k USING onchain_desk.scan_cursor c WHERE k.block_number > c.block_number;
