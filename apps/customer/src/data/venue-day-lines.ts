import { TRADE_DAY_LINES, type DayLine } from '@intafaced/contracts/trade-day-lines-procedures';
import type { VenueCandle } from '@intafaced/contracts/trade-venue-door';
import type { DataEnv } from './queries';
import { combine, constantSource, switchMap, type Source } from './source';
import type { Loadable } from './types';

const INTERVAL_MS = 60_000;

export const candlesOf = (line: DayLine): VenueCandle[] =>
  line.openAt.map((openAt, i) => ({
    openAt,
    openPrice: line.open[i]!,
    highPrice: line.high[i]!,
    lowPrice: line.low[i]!,
    closePrice: line.close[i]!,
    baseVolume: line.volume[i]!,
  }));

type KeptLines = { asOf: number; lines: Record<string, DayLine> | null };

/** The last day of every market the service keeps, in one read. `lines` is null where it keeps none. */
export function keptDayLines(env: DataEnv): Source<KeptLines> {
  const kept = env.poller.source('venue-day-lines', (signal) => env.api.call(TRADE_DAY_LINES, undefined, { signal }), {
    intervalMs: INTERVAL_MS,
  });
  return combine([kept] as const, ([snap]): Loadable<KeptLines> => {
    if (snap.status === 'refused') return { status: 'ready', asOf: 0, data: { asOf: 0, lines: null } };
    if (snap.status !== 'ready') return snap;
    return { status: 'ready', asOf: snap.asOf, data: { asOf: snap.asOf, lines: snap.data.kept ? snap.data.lines : null } };
  });
}

/**
 * The last day of many markets at once. The service keeps them all, so one read draws a whole list. Where it keeps none,
 * `own` reads each market by itself.
 */
export function dayLinesSource<T>(
  env: DataEnv,
  symbols: readonly string[],
  own: () => Source<Record<string, T>>,
  drawn: (candles: readonly VenueCandle[]) => T | null,
): Source<Record<string, T>> {
  if (symbols.length < 2) return own();
  return switchMap(
    keptDayLines(env),
    (read) => (read.lines ? `kept:${read.asOf}` : 'own'),
    (read) => {
      if (!read.lines) return own();
      const data: Record<string, T> = {};
      for (const symbol of symbols) {
        const line = read.lines[symbol];
        const day = line ? drawn(candlesOf(line)) : null;
        if (day !== null) data[symbol] = day;
      }
      return constantSource({ status: 'ready', data, asOf: read.asOf });
    },
  );
}
