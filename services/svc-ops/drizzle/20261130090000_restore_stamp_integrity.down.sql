-- intafaced:destructive — reversal of 20261130090000_restore_stamp_integrity.sql
--
-- Lossy: each stamp's integrity is dropped, so the joint check judges every stamp by position alone again.
ALTER TABLE ops.restore_stamps DROP COLUMN integrity;
