-- When a trade happened, beside its block: whoever reads what they did sees the day and the hour. What isn't among the blocks we keep stays empty, and the
-- service asks the network for it.
ALTER TABLE onchain_desk.fills ADD COLUMN block_time bigint;
UPDATE onchain_desk.fills f SET block_time = c.block_time FROM onchain_desk.scan_checkpoints c WHERE c.block_number = f.block_number;
