import { useMemo } from 'react';
import { useSparklines, useVenueDays, withRange, type DayRange, type Decimal, type VenueDay } from './deps';
import { isPerp, type Entry } from './select';

export interface DayLines {
  lines: Record<string, Decimal[]>;
  days: Record<string, VenueDay>;
  spotLoading: boolean;
  daysLoading: boolean;
}

const NONE: Record<string, never> = {};

export const readsVenueDay = (entry: Entry): boolean => isPerp(entry) || entry.market.venue === true;

export function useDayLines(entries: readonly Entry[]): DayLines {
  const spotSymbols = useMemo(() => entries.filter((entry) => !readsVenueDay(entry)).map((entry) => entry.market.symbol), [entries]);
  const venueSymbols = useMemo(() => entries.filter(readsVenueDay).map((entry) => entry.market.symbol), [entries]);
  const spot = useSparklines(spotSymbols);
  const venue = useVenueDays(venueSymbols);
  return useMemo(() => {
    const spotLines = spot.status === 'ready' ? spot.data : NONE;
    const days = venue.status === 'ready' ? venue.data : NONE;
    const lines: Record<string, Decimal[]> = { ...spotLines };
    for (const [symbol, day] of Object.entries(days)) lines[symbol] = day.closes;
    return { lines, days, spotLoading: spot.status === 'loading', daysLoading: venue.status === 'loading' };
  }, [spot, venue]);
}

export function withDayRange(entry: Entry, days: Readonly<Record<string, DayRange>>): Entry {
  const day = readsVenueDay(entry) ? days[entry.market.symbol] : undefined;
  const ticker = entry.ticker && withRange(entry.ticker, day);
  return ticker === entry.ticker ? entry : { ...entry, ticker };
}
