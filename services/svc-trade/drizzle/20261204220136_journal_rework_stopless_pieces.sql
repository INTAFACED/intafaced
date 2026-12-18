-- trade.user_venue_journal_trades, trade.user_venue_journal_replays: a trade whose entry the venue filled in pieces was
-- kept with no stop although it opened with one (#13553). Mark those rows incomplete, so the next read of the journal
-- works them again from the venue and replaces them (trade-journal-store.ts `keep`); a row the venue can no longer
-- complete stays as it is. Reversal: 20261204220136_journal_rework_stopless_pieces.down.sql

UPDATE trade.user_venue_journal_replays r
SET complete = false
FROM trade.user_venue_journal_trades t
WHERE r.venue_id = t.venue_id AND r.owner = t.owner AND r.sub_account = t.sub_account AND r.trade_id = t.trade_id
  AND t.trade ->> 'plannedStop' IS NULL AND t.trade #>> '{fills,1,opening}' = 'true';

UPDATE trade.user_venue_journal_trades
SET complete = false
WHERE trade ->> 'plannedStop' IS NULL AND trade #>> '{fills,1,opening}' = 'true';
