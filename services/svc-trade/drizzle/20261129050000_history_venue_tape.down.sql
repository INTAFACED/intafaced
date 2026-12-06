DROP TABLE IF EXISTS trade.history_venue_book_snapshots;
DROP TABLE IF EXISTS trade.history_venue_gaps;
DROP TABLE IF EXISTS trade.history_venue_reads;
DROP TABLE IF EXISTS trade.history_venue_prints;
DELETE FROM trade.history_corrections c USING trade.history_datasets d
  WHERE d.venue_id IS NOT NULL AND (c.dataset_id = d.id OR c.superseding_dataset_id = d.id);
DELETE FROM trade.history_datasets WHERE venue_id IS NOT NULL;
ALTER TABLE trade.history_datasets DROP CONSTRAINT IF EXISTS history_datasets_one_source_ck;
ALTER TABLE trade.history_datasets DROP COLUMN IF EXISTS venue_id;
ALTER TABLE trade.history_datasets ALTER COLUMN market_id SET NOT NULL;
