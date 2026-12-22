import { useNow } from '../../../../shared/use-now';
import type { VenueMarket } from '../../venue-api';
import type { VenueBookRead } from '../../venue-api';
import { liveBook } from '../../venue/live-reads';
import { useFreshAsOf, useVenueRead, type SharedRead } from '../../venue/shared-read';
import { VENUE_POLL_MS } from '../../venue/poll';
import { useAsOfText, useVenueApi } from '../../venue/VenueKit';
import { usePreferences } from '../../../../shared/preferences';
import { clockTime, dayIn } from '../../../../shared/time';
import { useSeenAt } from '../perps/desk-data-status';
import { depthCopy } from './depth-copy';

export { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
export { fractionDigits } from '../../../../data/decimal';
export { DIRECTION_GLYPH, UNKNOWN } from '../../../../data';
export type Direction = 'up' | 'down' | 'flat';

const LEVELS = 20;
const QUIET_MS = 10_000;
const CLOCKS_APART_MS = 10 * 60_000;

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

export function useBookState(read: SharedRead<{ asOf: string }>, market: VenueMarket) {
  const { t } = depthCopy.useCopy();
  const asOf = useFreshAsOf(read.data);
  const seen = useSeenAt(asOf);
  const stamp = useAsOfText();
  const { timeZone } = usePreferences();
  const now = useNow(1_000);
  const asOfWords = (iso: string) =>
    dayIn(iso, timeZone) === dayIn(now, timeZone) ? t('As of time', { time: clockTime(iso, timeZone, { seconds: true }) }) : stamp(iso);
  const quiet = read.data === null || seen === null ? 0 : now - seen;
  const behind = asOf === null ? 0 : now - Date.parse(asOf);
  const old = behind >= CLOCKS_APART_MS;
  const seconds = Math.floor((old ? behind : quiet) / 1_000);
  const age =
    seconds < 120
      ? t('Seconds', { n: String(seconds) })
      : seconds < 7_200
        ? t('Minutes', { n: String(Math.floor(seconds / 60)) })
        : t('Hours', { n: String(Math.floor(seconds / 3_600)) });
  const stopped = old || quiet >= QUIET_MS ? age : null;
  const closed = market.status && market.status in CLOSED ? CLOSED[market.status as keyof typeof CLOSED] : null;
  if (closed) return { kind: 'closed', words: t(closed), stopped } as const;
  if (stopped) return { kind: 'stopped', words: old && asOf ? asOfWords(asOf) : t('No update', { age: stopped }), stopped } as const;
  if (read.data === null) return { kind: 'waiting', words: '', stopped } as const;
  return read.live
    ? ({ kind: 'live', words: t('Live'), stopped } as const)
    : ({ kind: 'polled', words: t('Polled', { seconds: String(VENUE_POLL_MS / 1_000) }), stopped } as const);
}
