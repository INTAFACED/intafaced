import { useMemo, useRef, useState } from 'react';
import { useRunning } from '../../../../shared/running';
import type { VenueMarket } from '../../venue-api';
import type { VenueBookRead } from '../../venue-api';
import { liveBook } from '../../venue/live-reads';
import { clockOf, useVenueRead, type SharedRead } from '../../venue/shared-read';
import { VENUE_POLL_MS } from '../../venue/poll';
import { useVenueApi } from '../../venue/VenueKit';
import { depthCopy } from './depth-copy';

export { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
export { fractionDigits } from '../../../../data/decimal';
export { DIRECTION_GLYPH, UNKNOWN } from '../../../../data';
export type Direction = 'up' | 'down' | 'flat';

const LEVELS = 20;
const QUIET_MS = 10_000;

export function useDeepBook(symbol: string): SharedRead<VenueBookRead> {
  const venue = useVenueApi();
  return useVenueRead(
    (signal) => venue.book(symbol, LEVELS, signal),
    `venue-book-${LEVELS}:${symbol}`,
    VENUE_POLL_MS,
    liveBook(symbol, LEVELS),
  );
}

const CLOSED = { halted: 'Halted', cancel_only: 'Cancel only', delisted: 'Delisted' } as const;

function useQuietSeconds(data: { asOf: string } | null): number | null {
  const lastData = useRef<{ asOf: string } | null>(null);
  const seen = useRef<{ asOf: string; at: number } | null>(null);
  const [quietSeconds, setQuietSeconds] = useState<number | null>(null);
  if (data !== lastData.current) {
    lastData.current = data;
    const next = data ? (clockOf(data).asOf() ?? data.asOf) : null;
    if (next === null) seen.current = null;
    else if (next !== seen.current?.asOf) seen.current = { asOf: next, at: Date.now() };
  }
  const runner = useMemo(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopWatch: (() => void) | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!data || !seen.current) return;
      const elapsed = Date.now() - seen.current.at;
      if (elapsed >= QUIET_MS) {
        setQuietSeconds(Math.floor(elapsed / 1_000));
        timer = setTimeout(arm, 1_000 - (elapsed % 1_000));
      } else {
        setQuietSeconds((prev) => (prev === null ? prev : null));
        timer = setTimeout(arm, QUIET_MS - elapsed);
      }
    };
    return {
      start: () => {
        if (!data) {
          setQuietSeconds((prev) => (prev === null ? prev : null));
          return;
        }
        const clock = clockOf(data);
        const onClock = () => {
          const next = clock.asOf();
          if (next !== null && next !== seen.current?.asOf) {
            seen.current = { asOf: next, at: Date.now() };
            arm();
          }
        };
        stopWatch = clock.watch(onClock);
        onClock();
        arm();
      },
      stop: () => {
        clearTimeout(timer);
        timer = undefined;
        stopWatch?.();
        stopWatch = undefined;
      },
    };
  }, [data]);
  useRunning(runner);
  if (data === null || seen.current === null) return null;
  const elapsed = Date.now() - seen.current.at;
  return elapsed >= QUIET_MS ? Math.floor(elapsed / 1_000) : quietSeconds;
}

export function useBookState(read: SharedRead<{ asOf: string }>, market: Pick<VenueMarket, 'status'>) {
  const { t } = depthCopy.useCopy();
  const seconds = useQuietSeconds(read.data);
  const age =
    seconds === null ? null : seconds < 120 ? t('Seconds', { n: String(seconds) }) : t('Minutes', { n: String(Math.floor(seconds / 60)) });
  const stopped = age;
  const closed = market.status && market.status in CLOSED ? CLOSED[market.status as keyof typeof CLOSED] : null;
  if (closed) return { kind: 'closed', words: t(closed), stopped } as const;
  if (stopped) return { kind: 'stopped', words: t('No update', { age: stopped }), stopped } as const;
  if (read.data === null) return { kind: 'waiting', words: '', stopped } as const;
  return read.live
    ? ({ kind: 'live', words: t('Live'), stopped } as const)
    : ({ kind: 'polled', words: t('Polled', { seconds: String(VENUE_POLL_MS / 1_000) }), stopped } as const);
}
