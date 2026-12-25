-- Covering UTC-day + sequence indexes for O(D log N) loose index scans in
-- SqlVenueHistory.daysToBuild() and activeDays(), replacing full-history
-- sequential scans and external disk sorts on history_venue_prints and
-- history_venue_book_snapshots.

CREATE INDEX IF NOT EXISTS history_venue_prints_market_utc_day_seq_idx
  ON trade.history_venue_prints (venue_id, symbol, ((traded_at AT TIME ZONE 'UTC')::date) DESC, sequence DESC);

CREATE INDEX IF NOT EXISTS history_venue_book_snapshots_market_utc_day_seq_idx
  ON trade.history_venue_book_snapshots (venue_id, symbol, ((captured_at AT TIME ZONE 'UTC')::date) DESC, sequence DESC);
