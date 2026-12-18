-- Reversal of 20261130174341_p2p_reputation_seller_release_samples.sql: nothing to undo in the schema. The recount
-- replaced counters that held buyers' samples by mistake; putting those back would restore the bug, and the old
-- values were never recorded per side, so this reversal leaves the recounted rows as they are.
SELECT 1;
