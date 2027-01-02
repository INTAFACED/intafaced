import { add, compare, div, isNegative, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  hasSubAccountReads,
  type UserVenue,
  type UserVenueAccount,
  type UserVenueOrder,
  type UserVenuePosition,
} from '@intafaced/venue-contracts';
import { startOfUtcDay, type DayCounter } from '../../venue/daily-loss.js';
import { stopsOf } from '../../venue/urgent-notice-math.js';
import { lossAtStop, type Exposure } from './run-limits.js';

/** Something the figures need can't be read right now. Its words are for the person. */
export class Unreadable extends Error {}

export interface OpenPosition extends Exposure {
  readonly position: UserVenuePosition;
  /** The prices of the stops that count for it (`coverOfStops`), each closing a part of it. */
  readonly stops: readonly Amount[];
  /** Together they close all of it. */
  readonly covered: boolean;
}
/** What was set aside for a position and what that one made since, where nothing else stands behind it. That money stands behind no other one. */
const setAside = ({ marginMode, margin, unrealisedPnl }: UserVenuePosition) =>
  marginMode === 'isolated' ? { setAside: add(margin, unrealisedPnl) } : {};

export interface AccountStands {
  readonly equity: Amount;
  readonly open: readonly OpenPosition[];
  readonly orders: readonly UserVenueOrder[];
  /** When the oldest part of this was true. */
  readonly asOf: Date;
}
export interface AccountNow extends AccountStands {
  /** What it made since the day began, with what is open at the price of now, its fees and its funding. */
  readonly day: Amount;
  /** When the oldest part of what stands there was true, without the lists that its day is counted from. */
  readonly stoodAt: Date;
}

export type FeeBps = (symbol: string) => Promise<Amount>;

const notionalOf = (p: UserVenuePosition): Amount => mul(p.size, p.markPrice, 'ceil');

/**
 * One position with the stops that protect it, by the one definition the screens and the notices use too. Without a whole stop it can lose everything it
 * is worth, so that is what it counts for. Where a stop stands and nobody knows whether the forced close comes before it, this throws: guessed either way,
 * a run would add to a trade nothing protects, or close one that is protected.
 */
export async function openPosition(position: UserVenuePosition, orders: readonly UserVenueOrder[], feeBps: FeeBps): Promise<OpenPosition> {
  const { kind, parts, weak } = stopsOf(position, orders);
  const covered = kind === 'whole';
  if (!covered && weak.some(({ worth }) => worth === 'unsure'))
    throw new Unreadable(`the exchange doesn't say where ${position.symbol} would be liquidated`);
  const stops = parts.map(({ exit }) => exit.trigger);
  const notional = notionalOf(position);
  // The price meets them in this order.
  const farthest = stops.at(-1) ?? null;
  const every = { symbol: position.symbol, position, stops, notional, ...setAside(position) };
  if (!covered || farthest === null) return { ...every, covered: false, lossAtStop: notional };
  // A stop on the winning side of the price can only cost what closing costs.
  const isPast = position.side === 'long' ? compare(farthest, position.markPrice) > 0 : compare(farthest, position.markPrice) < 0;
  const exit = await feeBps(position.symbol);
  const loss = lossAtStop({
    size: position.size,
    from: isPast ? farthest : position.markPrice,
    stop: farthest,
    feeBps: { entry: ZERO, exit },
  });
  return { ...every, covered: true, lossAtStop: loss, stop: { isLong: position.side === 'long', size: position.size, at: farthest } };
}

/** What stands on an account now: that is known also while its day can't be counted. */
export async function accountStands(venue: UserVenue, account: UserVenueAccount, feeBps: FeeBps): Promise<AccountStands> {
  if (!venue.accountSummary) throw new Unreadable(`${venue.venue.displayName} doesn't say what an account is worth`);
  // Positions first: a stop that goes off in between is gone from both, and one that comes is seen with its position on the next look.
  const held = await venue.positions(account);
  const positions = held.value.filter((p) => compare(p.size, ZERO) > 0);
  const [orders, summary] = await Promise.all([venue.openOrders(account), venue.accountSummary(account)]);
  const open = await Promise.all(positions.map((position) => openPosition(position, orders.value, feeBps)));
  return { equity: summary.value.equity, open, orders: orders.value, asOf: oldest([held, orders, summary]) };
}

/** One account, read whole or not at all. */
export async function accountNow(
  venue: UserVenue,
  account: UserVenueAccount,
  {
    asset,
    now,
    days,
    feeBps,
    fresh = false,
  }: {
    readonly asset: string;
    readonly now: Date;
    readonly days: DayCounter;
    readonly feeBps: FeeBps;
    /** Asks for the trades of the day anew, where the answer of a moment ago could lack the last one. */
    readonly fresh?: boolean;
  },
): Promise<AccountNow> {
  const [stands, day] = await Promise.all([
    accountStands(venue, account, feeBps),
    days.count(venue, account, { asset, since: startOfUtcDay(now), fresh }),
  ]);
  return withDay(stands, day);
}

export const withDay = (stands: AccountStands, day: { readonly result: Amount; readonly asOf: Date }): AccountNow => ({
  ...stands,
  day: day.result,
  stoodAt: stands.asOf,
  asOf: oldest([stands, day]),
});

const oldest = (parts: readonly { readonly asOf: Date }[]): Date => new Date(Math.min(...parts.map(({ asOf }) => asOf.getTime())));

const MOVE_READS = 3;
const CENT = parseAmount('0.01');

/**
 * What an account is worth, and what it made since it was opened: the same without the money that was moved to it or from it. Both are of one look: of two
 * the price in between is in only one, and the dollars it makes there stand in a person's money as if they had always been there.
 */
export async function sinceOpened(venue: UserVenue, account: UserVenueAccount): Promise<{ readonly worth: Amount; readonly made: Amount }> {
  if (!venue.ownMoves || !venue.accountSummary) throw new Unreadable(`${venue.venue.displayName} doesn't say what was moved to an account`);
  for (let read = 1; read <= MOVE_READS; read += 1) {
    const before = (await venue.ownMoves(account)).value;
    const { equity } = (await venue.accountSummary(account)).value;
    // Money that moved between the two looks would count as made or lost.
    if ((await venue.ownMoves(account)).value.length !== before.length) continue;
    const made = before.reduce((sum, one) => (one.direction === 'in' ? sub(sum, one.amount) : add(sum, one.amount)), equity);
    return { worth: equity, made };
  }
  throw new Unreadable('money kept moving while the account was read');
}
export const madeSinceOpened = async (venue: UserVenue, account: UserVenueAccount): Promise<Amount> =>
  (await sinceOpened(venue, account)).made;

/**
 * An account that got all of its money today made the same by its trades as by what it is worth. Where the two differ, money came or went that the
 * exchange doesn't list yet, and nobody knows what was made. Only for one with nothing open: a price that moves between two looks is no such money.
 */
export async function isExplained(
  venue: UserVenue,
  account: UserVenueAccount,
  { day, since }: { readonly day: Amount; readonly since: Date },
): Promise<boolean> {
  const moves = (await venue.ownMoves?.(account))?.value ?? [];
  if (moves.some(({ movedAt }) => movedAt < since)) return true;
  const apart = sub(await madeSinceOpened(venue, account), day);
  return compare(isNegative(apart) ? sub(ZERO, apart) : apart, CENT) <= 0;
}

export interface WholeDay {
  readonly day: Amount;
  readonly lossAtStops: Amount;
  readonly asOf: Date;
}

/**
 * Everything of one person at the exchange on one day: the account they trade by hand and every one beside it. One of them that can't be read
 * means that nobody knows the sum, and this throws. What they opened by hand counts down to its stop too. Where it has none, it counts at the
 * price of now: nobody can say how much of it is still to be lost.
 */
export async function wholeDay(
  venue: UserVenue,
  { of, now: own }: { readonly of: { readonly owner: string; readonly subAccount: string }; readonly now: AccountNow },
  read: {
    readonly asset: string;
    readonly now: Date;
    readonly days: DayCounter;
    readonly feeBps: (account: UserVenueAccount) => FeeBps;
    readonly runs: ReadonlySet<string>;
  },
): Promise<WholeDay> {
  const { owner, subAccount: ofRun } = of;
  if (!hasSubAccountReads(venue)) throw new Unreadable(`${venue.venue.displayName} lists no accounts beside the main one`);
  const main: UserVenueAccount = { venueId: venue.venue.id, owner, subAccount: null };
  const beside = (await venue.subAccounts(main)).value.map((one) => one.subAccount.toLowerCase()).filter((id) => id !== ofRun);
  const others = await Promise.all(
    [null, ...beside].map(async (subAccount) => {
      const account = { ...main, subAccount };
      return { subAccount, ...(await accountNow(venue, account, { ...read, feeBps: read.feeBps(account) })) };
    }),
  );
  const isOfRun = (subAccount: string | null) => subAccount !== null && read.runs.has(subAccount);
  const atStops = (open: readonly OpenPosition[], every: boolean): Amount =>
    open.reduce((sum, one) => (every || one.covered ? add(sum, one.lossAtStop) : sum), ZERO);
  return {
    day: others.reduce((sum, one) => add(sum, one.day), own.day),
    lossAtStops: others.reduce((sum, one) => add(sum, atStops(one.open, isOfRun(one.subAccount))), atStops(own.open, true)),
    asOf: oldest([own, ...others]),
  };
}

const TEN_THOUSAND = parseAmount('10000');

/** The price a move of so many basis points away, against whoever trades. */
export const movedAgainst = (side: 'buy' | 'sell', price: Amount, bps: Amount): Amount => {
  const by = side === 'buy' ? add(TEN_THOUSAND, bps) : sub(TEN_THOUSAND, bps);
  return isNegative(by) ? ZERO : div(mul(price, by, side === 'buy' ? 'floor' : 'ceil'), TEN_THOUSAND, side === 'buy' ? 'floor' : 'ceil');
};
