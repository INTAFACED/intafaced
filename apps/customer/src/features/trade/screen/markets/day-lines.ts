import { useMemo } from 'react';
import { useSparklines, useVenueDays, type Decimal, type VenueDay } from './deps';
import { isPerp, type Entry } from './select';

export interface DayLines {
  lines: Record<string, Decimal[]>;
  days: Record<string, VenueDay>;
  spotLoading: boolean;
}

const NONE: Record<string, never> = {};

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

export function withDayRange(entry: Entry, days: Record<string, VenueDay>): Entry {
  const day = entry.perp ? days[entry.market.symbol] : undefined;
  const ticker = entry.ticker;
  if (!day || !ticker || (ticker.high24h != null && ticker.low24h != null)) return entry;
  return { ...entry, ticker: { ...ticker, high24h: ticker.high24h ?? day.high, low24h: ticker.low24h ?? day.low } };
}
