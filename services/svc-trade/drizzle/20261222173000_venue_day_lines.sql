-- trade.venue_day_lines · the last day of hourly candles read for each listed venue market (src/venue/venue-day-lines.ts)
--
-- A copy of the venue's own public candles, kept so that every small chart is there right after a restart. The venue
-- allows about 55 of these reads a minute for the whole box, so a restart can't read them all again at once.

CREATE TABLE IF NOT EXISTS trade.venue_day_lines (
  venue_id text NOT NULL,
  symbol text NOT NULL,
  line jsonb NOT NULL,
  read_at timestamptz NOT NULL,
  PRIMARY KEY (venue_id, symbol)
);
