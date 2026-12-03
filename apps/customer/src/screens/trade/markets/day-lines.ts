import { useMemo } from 'react';
import { useSparklines, useVenueDays, type Decimal, type VenueDay } from './deps';
import { isPerp, type Entry } from './select';

export interface DayLines {
  /** Each market's last 24 hours as a line, by symbol: a spot market's from our own reads, a perpetual's from the venue's. */
  lines: Record<string, Decimal[]>;
  /** A perpetual's 24h high and low from the venue's own candles (its ticker carries none), by symbol. */
  days: Record<string, VenueDay>;
  spotLoading: boolean;
}

const NONE: Record<string, never> = {};

/** The day lines for the markets drawn: one read per market, a perpetual's from the venue's hourly candles. */
export function useDayLines(entries: readonly Entry[]): DayLines {
  const spotSymbols = useMemo(() => entries.filter((entry) => !isPerp(entry)).map((entry) => entry.market.symbol), [entries]);
  const perpSymbols = useMemo(() => entries.filter(isPerp).map((entry) => entry.market.symbol), [entries]);
  const spot = useSparklines(spotSymbols);
  const venue = useVenueDays(perpSymbols);
  return useMemo(() => {
    const spotLines = spot.status === 'ready' ? spot.data : NONE;
    const days = venue.status === 'ready' ? venue.data : NONE;
    const lines: Record<string, Decimal[]> = { ...spotLines };
    for (const [symbol, day] of Object.entries(days)) lines[symbol] = day.closes;
    return { lines, days, spotLoading: spot.status === 'loading' };
  }, [spot, venue]);
}

/**
 * The entry with its 24h high and low: the ticker's where it carries them, else a perpetual's from the venue's day. A
 * perpetual with no ticker yet stays without one: a range alone draws no price.
 */
export function withDayRange(entry: Entry, days: Record<string, VenueDay>): Entry {
  const day = entry.perp ? days[entry.market.symbol] : undefined;
  const ticker = entry.ticker;
  if (!day || !ticker || (ticker.high24h != null && ticker.low24h != null)) return entry;
  return { ...entry, ticker: { ...ticker, high24h: ticker.high24h ?? day.high, low24h: ticker.low24h ?? day.low } };
}
