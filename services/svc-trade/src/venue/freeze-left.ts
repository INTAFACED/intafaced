import type { Sql } from 'postgres';
import { z } from 'zod';
import { router } from '@intafaced/contracts/trpc';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import {
  VENUE_FREEZE_LEFT,
  type EndedStop,
  type KeptStop,
  type OpeningOrder,
  type VenueFreezeLeft,
} from '@intafaced/contracts/trade-venue-freeze-procedures';
import { add, compare, formatAmount, min, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  closedBy,
  standsAsExit,
  VENUE_ORDER_FINAL,
  venueClientOrderId,
  type StandingExit,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueFill,
  type UserVenueMarket,
  type UserVenueOrder,
} from '@intafaced/venue-contracts';
import { refusalOf } from './order-labels-router.js';
import type { PreparedActionStore } from './prepared-action-store.js';
import { SET_BEFORE_MS } from './stop-in-a-freeze.js';
import { UserVenueDoorError } from './user-venue-door.js';
import { venueChecks } from './venue-trade-clear.js';

/** Longer ago, somebody has had the time to look after their trades again, and the exchange no longer lists every fill since. */
const TOLD_MS = 30 * 24 * 60 * 60 * 1000;

/** A stop we hold ourselves, not the exchange. */
export interface OwnStop {
  readonly id: string;
  readonly venueId: string;
  readonly owner: string;
  readonly symbol: string;
  /** The side it closes with. */
  readonly closes: 'buy' | 'sell';
  readonly size: Amount;
  readonly price: Amount;
  /** When a freeze ended it. Null: it stands. */
  readonly endedAt: Date | null;
  /** Since when one on a coin has stood as it is now. Null: it isn't one that a freeze can leave. */
  readonly setAt: Date | null;
}
export interface FreezeLeftStore {
  /** Those that stand, and those a freeze ended after `since`. */
  stops(userId: string, since: Date): Promise<readonly OwnStop[]>;
  /** The entries whose stop we were to set once they fill. */
  entriesThatWait(userId: string): Promise<readonly { readonly venueId: string; readonly entryKey: string }[]>;
}

const stopRow = z.object({
  id: z.string(),
  venue_id: z.string(),
  owner: z.string(),
  symbol: z.string(),
  closes: z.enum(['buy', 'sell']),
  size: z.string(),
  price: z.string(),
  ended_at: z.date().nullable(),
  set_at: z.date().nullable(),
});
const entryRow = z.object({ venue_id: z.string(), entry_key: z.string() });

export class SqlFreezeLeftStore implements FreezeLeftStore {
  constructor(private readonly sql: Sql) {}

  async stops(userId: string, since: Date): Promise<readonly OwnStop[]> {
    const { sql } = this;
    const rows = await sql`
      SELECT id, venue_id, owner, symbol, 'sell' AS closes, COALESCE(exit_quantity, quantity) AS size, trigger_price AS price,
        CASE WHEN status IN ('cancelled', 'cancelling') THEN updated_at END AS ended_at,
        CASE WHEN status IN ('open', 'armed', 'firing') THEN COALESCE(terms_at, updated_at) END AS set_at
      FROM trade.user_venue_spot_conditionals
      WHERE user_id = ${userId}
        AND ((kind IN ('stop_limit', 'stop_market', 'oco') AND side = 'sell') OR (kind = 'bracket' AND side = 'buy' AND exit_quantity IS NOT NULL))
        AND (status IN ('placing', 'open', 'armed', 'firing')
          OR (status IN ('cancelled', 'cancelling') AND cancel_reason = 'account_frozen' AND updated_at >= ${since}))
      UNION ALL
      SELECT id, venue_id, owner, symbol, side, quantity,
        CASE WHEN kind = 'stop_market' THEN trigger_price WHEN side = 'sell' THEN best_price - trailing_distance ELSE best_price + trailing_distance END,
        CASE WHEN status = 'cancelled' THEN updated_at END, NULL
      FROM trade.user_venue_engine_protections
      WHERE user_id = ${userId}
        AND (status IN ('armed', 'firing') OR (status = 'cancelled' AND cancel_reason = 'account_frozen' AND updated_at >= ${since}))`;
    return stopRow
      .array()
      .parse([...rows])
      .map((r) => ({
        id: r.id,
        venueId: r.venue_id,
        owner: r.owner,
        symbol: r.symbol,
        closes: r.closes,
        size: parseAmount(r.size),
        price: parseAmount(r.price),
        endedAt: r.ended_at,
        setAt: r.set_at,
      }));
  }

  async entriesThatWait(userId: string) {
    const { sql } = this;
    const rows = await sql`
      SELECT venue_id, entry_key FROM trade.user_venue_entry_exits WHERE user_id = ${userId} AND kind = 'stop_loss' AND status = 'waiting'`;
    return entryRow
      .array()
      .parse([...rows])
      .map((r) => ({ venueId: r.venue_id, entryKey: r.entry_key }));
  }
}

/** The least that was held at any moment since `since`: what was sold and bought again since then had no stop to lose. */
export function heldAllAlong(
  now: Amount,
  fills: readonly UserVenueFill[],
  { since, closes, base }: { readonly since: Date; readonly closes: 'buy' | 'sell'; readonly base: string | null },
): Amount {
  let [held, least] = [now, now];
  const newestFirst = fills.filter((one) => one.filledAt >= since).toSorted((x, y) => y.filledAt.getTime() - x.filledAt.getTime());
  for (const one of newestFirst) {
    // A fee taken in the coin itself leaves with a sale, and never arrives with a purchase.
    const fee = base !== null && one.feeAsset === base ? add(one.venueFee, one.builderFee) : ZERO;
    held = one.side === closes ? add(held, add(one.amount, fee)) : sub(held, sub(one.amount, fee));
    least = min(least, held);
  }
  return compare(least, ZERO) > 0 ? least : ZERO;
}

export interface FreezeLeftDeps {
  readonly doors: readonly { venue(): Promise<UserVenue> }[];
  readonly signed: Pick<PreparedActionStore, 'ownerSignedAccounts'>;
  readonly store: FreezeLeftStore;
  readonly now: () => Date;
}

type Left = Pick<VenueFreezeLeft, 'stops' | 'orders'>;

export class FreezeLeft {
  constructor(private readonly deps: FreezeLeftDeps) {}

  async of(userId: string): Promise<VenueFreezeLeft> {
    const { deps } = this;
    if (deps.doors.length === 0) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
    const now = deps.now();
    const [stops, waits] = await Promise.all([
      deps.store.stops(userId, new Date(now.getTime() - TOLD_MS)),
      deps.store.entriesThatWait(userId),
    ]);
    const left: Left = { stops: [], orders: [] };
    const keeps: KeptStop[] = [];
    const unread: VenueFreezeLeft['unread'] = [];
    for (const door of deps.doors) {
      const venue = await door.venue();
      const { id: venueId } = venue.venue;
      const ours = stops.filter((one) => one.venueId === venueId);
      const signed = await deps.signed.ownerSignedAccounts(userId, venueId);
      const accounts = new Map(
        [...signed, ...ours.map(({ owner }) => ({ owner, subAccount: null }))].map(({ owner, subAccount }) => [
          `${owner}:${subAccount ?? ''}`,
          { venueId, owner, subAccount } satisfies UserVenueAccount,
        ]),
      );
      const entries = new Set(waits.filter((one) => one.venueId === venueId).map((one) => venueClientOrderId(venueId, one.entryKey)));
      const markets = (await venue.markets(null)).value;
      for (const { id, owner, symbol, size, price, setAt } of ours)
        if (setAt !== null && now.getTime() - setAt.getTime() > SET_BEFORE_MS)
          keeps.push({ id, account: { venueId, owner, subAccount: null }, symbol, size: formatAmount(size), price: formatAmount(price) });
      await Promise.all(
        [...accounts.values()].map(async (account) => {
          // What we hold a stop for is always on their first account.
          const own = account.subAccount === null ? ours.filter(({ owner }) => owner === account.owner) : [];
          const read = await this.ofAccount(venue, account, { stops: own, entries, markets }).catch(() => null);
          if (read === null) return void unread.push(account);
          left.stops.push(...read.stops);
          left.orders.push(...read.orders);
        }),
      );
    }
    const larger = (x: EndedStop, y: EndedStop) =>
      x.symbol === y.symbol ? compare(parseAmount(y.size), parseAmount(x.size)) : x.symbol < y.symbol ? -1 : 1;
    return { stops: left.stops.toSorted(larger), orders: left.orders, keeps, unread, asOf: now.toISOString() };
  }

  private async ofAccount(
    venue: UserVenue,
    account: UserVenueAccount,
    known: { readonly stops: readonly OwnStop[]; readonly entries: ReadonlySet<string>; readonly markets: readonly UserVenueMarket[] },
  ): Promise<Left> {
    const markets = new Map(known.markets.map((one) => [one.symbol, one]));
    // An exit for the whole of a trade stands at the exchange with nothing in `remaining`, so it is only left out where something opens.
    const standing = (await venue.openOrders(account)).value.filter((one) => !VENUE_ORDER_FINAL[one.status]);
    const opens = (one: UserVenueOrder) =>
      compare(one.remaining, ZERO) > 0 && !one.reduceOnly && !(markets.get(one.symbol)?.kind === 'spot' && one.side === 'sell');
    const orders = standing.filter(opens).map((one): OpeningOrder => ({
      account,
      venueOrderId: one.venueOrderId,
      venueClientOrderId: one.venueClientOrderId,
      symbol: one.symbol,
      side: one.side,
      size: formatAmount(one.remaining),
      price: formatAmount(one.price),
      triggerPrice: one.trigger ? formatAmount(one.trigger.price) : null,
      stopCannotFollow: one.venueClientOrderId !== null && known.entries.has(one.venueClientOrderId.toLowerCase()),
    }));
    const ended = known.stops.flatMap((one) => (one.endedAt === null ? [] : [{ ...one, endedAt: one.endedAt }]));
    if (ended.length === 0) return { stops: [], orders };

    const since = new Date(Math.min(...ended.map((one) => one.endedAt.getTime())));
    const isCoin = (symbol: string) => markets.get(symbol)?.kind === 'spot';
    const [positions, balances, fills] = await Promise.all([
      venue.positions(account),
      ended.some((one) => isCoin(one.symbol)) ? venue.balances(account) : null,
      venue.fills(account, since),
    ]);
    const stops: EndedStop[] = [];
    for (const key of new Set(ended.map((one) => `${one.closes} ${one.symbol}`))) {
      const of = <T extends { readonly symbol: string }>(all: readonly T[], side: (one: T) => string) =>
        all.filter((one) => `${side(one)} ${one.symbol}` === key);
      // The one the price would have reached first comes first: where two stood for the same coins, that is the one they miss.
      const gone = of(ended, (one) => one.closes).toSorted(
        (x, y) => (x.closes === 'sell' ? compare(y.price, x.price) : compare(x.price, y.price)) || (x.id < y.id ? -1 : 1),
      );
      const [first] = gone;
      if (!first) continue;
      const { symbol, closes } = first;
      const endedAt = new Date(Math.min(...gone.map((one) => one.endedAt.getTime())));
      const market = markets.get(symbol);
      const base = isCoin(symbol) ? (market?.baseAsset ?? null) : null;
      const position = positions.value.find((one) => one.symbol === symbol && one.side === (closes === 'sell' ? 'long' : 'short'));
      const held = base === null ? position?.size : balances?.value.find((one) => one.asset === base)?.total;
      const side = closes === 'sell' ? 'long' : 'short';
      const others: StandingExit[] = [
        ...standing.flatMap((one) =>
          one.trigger && (base === null ? standsAsExit({ symbol, side }, one, 'stop_loss') : sellsCoin(one, symbol))
            ? [{ trigger: one.trigger.price, size: one.remaining, limit: false }]
            : [],
        ),
        ...of(
          known.stops.filter((one) => one.endedAt === null),
          (one) => one.closes,
        ).map((one) => ({ trigger: one.price, size: one.size, limit: false, ours: true })),
      ];
      const inMarket = fills.value.filter((one) => one.symbol === symbol);
      const stayed = heldAllAlong(held ?? ZERO, inMarket, { since: endedAt, closes, base });
      let { bare } = closedBy({ side, size: stayed }, 'stop', others);
      for (const one of gone) {
        const size = min(one.size, bare);
        if (compare(size, market?.lotSize ?? ZERO) < 0 || compare(size, ZERO) <= 0) continue;
        bare = sub(bare, size);
        stops.push({
          id: one.id,
          account,
          symbol,
          holds: base !== null ? 'coin' : closes === 'sell' ? 'long' : 'short',
          size: formatAmount(size),
          price: formatAmount(one.price),
          entryPrice: base === null && position ? formatAmount(position.entryPrice) : null,
          endedAt: one.endedAt.toISOString(),
        });
      }
    }
    return { stops, orders };
  }
}

/** A stop for a coin stands without the word that it only closes: it can only sell what is there. */
const sellsCoin = (one: UserVenueOrder, symbol: string): boolean =>
  one.symbol === symbol &&
  one.side === 'sell' &&
  one.waitsForEntry !== true &&
  one.trigger?.state === 'waiting' &&
  one.trigger.role === 'stop_loss';

export function venueFreezeRouter(left: FreezeLeft | null | undefined) {
  return router({
    left: mountRecord(
      VENUE_FREEZE_LEFT,
      ({ ctx }) => {
        if (!left) throw new UserVenueDoorError('no venue is connected on this deployment', 'trade.user_venue_off', 503);
        return left.of(ctx.principal.userId);
      },
      { refusalOf, checks: venueChecks },
    ),
  });
}
