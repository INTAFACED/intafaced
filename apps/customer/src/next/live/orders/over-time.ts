import type { VenueOrderOverTime } from '@intafaced/contracts/trade-venue-door';
import type { Known, OverTime } from '../../plug';
import { twapsIn, workingTwap } from '../../base/spread';
import { orNone, own, whose } from '../account';
import { venueStatus } from '../services';
import { live, map, perObject } from '../store';
import type { Pieces } from './still-trades';

/** The exchange sends a piece every half minute. */
const PIECE_MS = 15_000;
const read = own(
  (one) => `next-over-time:${one}`,
  (from, one, signal) => orNone(from.ordersOverTime(one, signal)),
  PIECE_MS,
);
/** The practice exchange carries out no order over time: ours there are `spreads`. */
const NONE = { value: [], at: 0 };
const made = perObject((rows: readonly VenueOrderOverTime[]) =>
  rows
    .map((one): OverTime => ({
      id: one.venueOrderId,
      market: one.symbol,
      side: one.side,
      size: one.amount,
      filled: one.filled,
      closesOnly: one.reduceOnly,
      ends: one.endsAt === null ? null : Date.parse(one.endsAt),
      startsAt: one.startsAt,
    }))
    .filter(workingTwap),
);
/** What the exchange itself works off for this account, started in another app. Without an answer it is unknown, never none. */
export const overTime = live<readonly OverTime[]>(whose, (get) =>
  get(venueStatus).up?.venue.practice === true ? NONE : map(read(get), made),
);
/**
 * The same for whoever goes by it. Null: it couldn't be read, and an empty list that stands since before a read failed says as little. Undefined: it is still
 * on its way.
 */
export const piecesIn = (now: Known<readonly OverTime[]>): Pieces =>
  now.is === 'known' ? now.value : now.is === 'loading' ? undefined : now.is === 'old' && now.value.length > 0 ? now.value : null;
// A fresh answer is still independent of the position read. A stale one cannot tell a review what remains.
const separate = perObject((now: Known<readonly OverTime[]>) => twapsIn(now).current.map((one) => ({ ...one, separate: true as const })));
export const forReview = (now: Known<readonly OverTime[]>): Pieces =>
  now.is === 'known' ? separate(now) : now.is === 'loading' ? undefined : null;
/** A close never waits longer than this to hear of them. */
const HEARD_MS = 1_000;
/** As it is now, for a review: asked for where no screen shows it. */
export const piecesNow = (): Promise<Pieces> =>
  new Promise((resolve) => {
    let done = false;
    const end = (): void => {
      if (done) return;
      done = true;
      const pieces = forReview(overTime.read());
      clearTimeout(timer);
      // the watching may still be about to begin
      queueMicrotask(() => stop());
      resolve(pieces === undefined ? null : pieces);
    };
    const look = (): void => {
      const { is } = overTime.read();
      if (is === 'known' || is === 'unknown') end();
    };
    const timer = setTimeout(end, HEARD_MS);
    const stop = overTime.watch(look);
    look();
  });
