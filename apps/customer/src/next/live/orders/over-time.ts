import type { VenueOrderOverTime } from '@intafaced/contracts/trade-venue-door';
import type { OverTime } from '../../plug';
import { orNone, own, whose } from '../account';
import { venueStatus } from '../services';
import { live, map, perObject } from '../store';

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
  rows.map((one): OverTime => ({
    id: one.venueOrderId,
    market: one.symbol,
    side: one.side,
    size: one.amount,
    filled: one.filled,
    closesOnly: one.reduceOnly,
    ends: one.endsAt === null ? null : Date.parse(one.endsAt),
    startsAt: one.startsAt,
  })),
);
/** What the exchange itself works off for this account, started in another app. Without an answer it is unknown, never none. */
export const overTime = live<readonly OverTime[]>(whose, (get) =>
  get(venueStatus).up?.venue.practice === true ? NONE : map(read(get), made),
);
