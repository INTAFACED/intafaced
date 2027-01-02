/**
 * "You can go", kept true while they are away. When somebody walks away from their trades, how each of them stands is read from the exchange and kept. The
 * urgent watch (`urgent-notice-watch.ts`) holds every later look against it and speaks once, when a stop is gone, when something opened that no stop covers
 * whole, or when the stops can lose much more than at that moment. A price that moves, a stop that closes a trade and a target that fills change nothing of it.
 */
import { logLine } from '@intafaced/feature-kit';
import type { Principal } from '@intafaced/auth';
import { add, compare, max, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type UserVenueAccount, type UserVenueOrder, type UserVenuePosition } from '@intafaced/venue-contracts';
import { dollarMarkets } from './dollar-markets.js';
import type { OwnerSignedAccount } from './prepared-action-store.js';
import type { UrgentAccount } from './urgent-notice-store.js';
import { centsOf, coinOfSymbol, evaluateStopCover, stopsOf } from './urgent-notice-math.js';
import { UserVenueDoorError, type UserVenueDoor } from './user-venue-door.js';
import { isVenueAwayError } from './venue-capabilities.js';
import type { Away, LeftTrade, WalkAwayStore } from './walk-away-store.js';

export type BrokenKind = 'opened' | 'stop_gone' | 'stuck' | 'larger' | 'several';
/** What isn't true any more. */
export interface Broken {
  readonly what: BrokenKind;
  readonly symbol: string;
  readonly coin: string;
  readonly side: 'long' | 'short';
  /** How much of the trade its stops still cover ("66%"). Null: nothing. */
  readonly coveredShare: string | null;
  /** How much more the stops can lose than when they left, in dollars and cents. */
  readonly more: string | null;
  /** Every trade it is about: one whose stop is gone isn't hidden behind another. */
  readonly symbols: readonly string[];
}

/** Much larger: a quarter more than they left with, and never for a few dollars. */
const MUCH = parseAmount('0.25');
const LEAST = parseAmount('5');

/** What the stops of a trade lose from `from`. Below zero: they lock in a profit. */
function lossAtStops(position: UserVenuePosition, orders: readonly UserVenueOrder[], from: Amount): Amount {
  const { parts } = stopsOf(position, orders);
  return parts.reduce((sum, { exit, size }) => {
    const away = position.side === 'long' ? sub(from, exit.trigger) : sub(exit.trigger, from);
    return add(sum, mul(size, away, 'ceil'));
  }, ZERO);
}

/** How it stands now, or null where a trade has no stop for all of it: then nobody can walk away. `inDollars`: whether what a market costs counts in dollars. */
export function leftAs(
  positions: readonly UserVenuePosition[],
  orders: readonly UserVenueOrder[],
  inDollars: (symbol: string) => boolean,
): Pick<Away, 'trades' | 'worst'> | null {
  const open = positions.filter((one) => one.size > ZERO);
  if (open.some((one) => evaluateStopCover(one, orders).kind !== 'whole')) return null;
  return {
    trades: open.map((one): LeftTrade => {
      const last = stopsOf(one, orders).parts.at(-1)?.exit.trigger ?? ZERO;
      return { symbol: one.symbol, side: one.side, size: one.size, atStops: lossAtStops(one, orders, one.entryPrice), last };
    }),
    worst: open
      .filter((one) => inDollars(one.symbol))
      .reduce((sum, one) => add(sum, max(ZERO, lossAtStops(one, orders, one.markPrice))), ZERO),
  };
}

/** Markets where a stop has fired and is still closing its trade. */
export const firing = (positions: readonly UserVenuePosition[], orders: readonly UserVenueOrder[]): readonly string[] =>
  positions
    .filter(
      ({ symbol, side, size }) =>
        size > ZERO &&
        orders.some(
          (one) =>
            one.symbol === symbol &&
            one.reduceOnly &&
            one.side === (side === 'long' ? 'sell' : 'buy') &&
            one.trigger?.role === 'stop_loss' &&
            one.trigger.state === 'triggered' &&
            (one.status === 'open' || one.status === 'partially_filled'),
        ),
    )
    .map((one) => one.symbol);

/**
 * What stopped being true since they left. Null: everything they left with still holds. `fired`: where a stop is closing its trade right now, and whether it
 * has been at it for so long that the book doesn't take the rest (`stuck`). Until then it does what it is for, and that is no news.
 */
export function brokenSince(
  away: Pick<Away, 'trades' | 'worst'>,
  positions: readonly UserVenuePosition[],
  orders: readonly UserVenueOrder[],
  inDollars: (symbol: string) => boolean,
  fired: ReadonlyMap<string, 'closing' | 'stuck'> = new Map(),
): Broken | null {
  const bare: Broken[] = [];
  const grown: { position: UserVenuePosition; by: Amount }[] = [];
  for (const position of positions) {
    if (position.size <= ZERO) continue;
    const { symbol, side, size } = position;
    if (fired.get(symbol) === 'closing') continue;
    const was = away.trades.find((one) => one.symbol === symbol && one.side === side);
    const isMore = !was || compare(size, was.size) > 0;
    const cover = evaluateStopCover(position, orders);
    if (cover.kind === 'whole') {
      // What a stop or a target closed meanwhile took its own part along: what is left is only worse off where a stop now stands beyond the last one.
      const by =
        was && compare(size, was.size) < 0
          ? lossAtStops(position, orders, was.last)
          : sub(lossAtStops(position, orders, position.entryPrice), was ? was.atStops : ZERO);
      if (by > ZERO && inDollars(symbol)) grown.push({ position, by });
      continue;
    }
    // A liquidation price that crept past the stop has a warning of its own (`late_stop`), and what the exchange doesn't say is no news.
    if (!isMore && (cover.kind === 'late' || cover.kind === 'unsure')) continue;
    bare.push({
      what: isMore ? 'opened' : fired.get(symbol) === 'stuck' ? 'stuck' : 'stop_gone',
      symbol,
      coin: coinOfSymbol(symbol),
      side,
      coveredShare: cover.kind === 'part' ? cover.coveredShare : null,
      more: null,
      symbols: [symbol],
    });
  }
  const [first] = bare;
  if (first) return bare.length > 1 ? { ...first, what: 'several', coveredShare: null, symbols: bare.map((one) => one.symbol) } : first;

  const more = grown.reduce((sum, { by }) => add(sum, by), ZERO);
  if (compare(more, LEAST) < 0 || compare(more, mul(away.worst, MUCH, 'ceil')) < 0) return null;
  const [most] = grown.sort((a, b) => compare(b.by, a.by));
  if (!most) return null;
  const { symbol, side } = most.position;
  return { what: 'larger', symbol, coin: coinOfSymbol(symbol), side, coveredShare: null, more: centsOf(more, 'up'), symbols: [symbol] };
}

export type WalkAwayErrorCode = 'trade.walk_away_unavailable' | 'trade.walk_away_request_invalid';
export class WalkAwayError extends Error {
  constructor(
    message: string,
    readonly code: WalkAwayErrorCode,
  ) {
    super(message);
    this.name = 'WalkAwayError';
  }
}

export interface WalkAwaysDeps {
  readonly door: Pick<UserVenueDoor, 'account' | 'venue'>;
  readonly store: Pick<WalkAwayStore, 'leave' | 'over'>;
  readonly signed: { ownerSignedAccounts(userId: string, venueId: string): Promise<readonly OwnerSignedAccount[]> };
  readonly now: () => Date;
}

export class WalkAways {
  constructor(private readonly deps: WalkAwaysDeps) {}

  /** They are at their trades again. Their press never waits for more than this, and if it gets lost they hear one message too many. */
  async cameBack(who: UrgentAccount): Promise<void> {
    try {
      await this.deps.store.over(who, this.deps.now());
    } catch (error) {
      process.stderr.write(logLine({ level: 'warn', msg: 'trade.walk_away.came_back_failed', message: String(error) }));
    }
  }

  /** What the exchange shows now is what is kept, whatever the screen said. Asking again after a lost answer only keeps it anew. */
  async start(
    principal: Principal,
    input: { readonly owner: string },
  ): Promise<{ state: 'watching' | 'not_covered' | 'not_linked'; since: string | null }> {
    const none = (state: 'not_covered' | 'not_linked') => ({ state, since: null });
    try {
      const account: UserVenueAccount = await this.deps.door.account(input.owner);
      const venue = await this.deps.door.venue();
      const mine = await this.deps.signed.ownerSignedAccounts(principal.userId, venue.venue.id);
      const isMine = mine.some((one) => one.owner.toLowerCase() === account.owner.toLowerCase() && one.subAccount === account.subAccount);
      if (!isMine) return none('not_linked');
      // Before the two reads: what the person sends from here on is newer than this.
      const leftAt = this.deps.now();
      const [positions, orders] = await Promise.all([venue.positions(account), venue.openOrders(account)]);
      const inDollars = await dollarMarkets(
        venue,
        positions.value.map((one) => one.symbol),
      );
      const stands = leftAs(positions.value, orders.value, inDollars);
      if (!stands) return none('not_covered');
      await this.deps.store.leave({
        userId: principal.userId,
        venueId: venue.venue.id,
        owner: account.owner,
        subAccount: account.subAccount,
        leftAt,
        ...stands,
      });
      return { state: 'watching', since: leftAt.toISOString() };
    } catch (error) {
      if (error instanceof UserVenueDoorError && error.status < 500)
        throw new WalkAwayError(error.message, 'trade.walk_away_request_invalid');
      if (error instanceof VenueRefusalError)
        throw new WalkAwayError(
          error.refusal.detail,
          isVenueAwayError(error) ? 'trade.walk_away_unavailable' : 'trade.walk_away_request_invalid',
        );
      throw error;
    }
  }
}
