import { add, compare, min, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { exitProtectsNow } from './entry-exits.js';

type PositionSide = 'long' | 'short';

/**
 * What protects an open trade, how much of it, at which price, and who carries it out. Every place that says "protected" asks here: the desk, Home, the
 * phone, Search and the notice that is sent while the app is closed. A trailing stop is one more stop, at the trigger where it stands now.
 */
export interface CoveredTrade {
  readonly side: PositionSide;
  readonly size: Amount;
  /** Where the exchange closes it by force. `none`: no price does. Null: the exchange doesn't say. */
  readonly end: Amount | 'none' | null;
}

export interface StandingExit {
  readonly trigger: Amount;
  /** What it closes. External: the exchange writes an exit for the whole position, whatever its size becomes, with size 0. */
  readonly size: Amount;
  /** It turns into a limit order, which a fast move can jump over. */
  readonly limit: boolean;
  /** Our service sends it when the price comes. Absent: it rests at the exchange. */
  readonly ours?: boolean;
}

/**
 * What a stop is worth when the price falls fast. Only `counts` protects: it closes at the market, stands at the exchange, and its price comes before the
 * forced close, with room. `unsure`: the exchange doesn't say where that is, so nobody can tell which comes first.
 */
export type StopWorth = 'counts' | 'late' | 'limit' | 'server' | 'unsure';

/**
 * A stop this close to the forced close, a thousandth of its price, doesn't count either. A stop at the market usually fills about that far past its price, and
 * the forced close itself moves by as much with a fill, a fee or an hour of funding. `behindEnd` in the app's `base/cover.ts` is the same rule on text.
 */
const ROOM = 1000n;
/** Whether the exchange can close a trade by force before its stop has closed it: the stop lies past that price, at it, or within `ROOM` of it. Null: nobody knows. */
export function forcedFirst({ side, end }: Pick<CoveredTrade, 'side' | 'end'>, trigger: Amount): boolean | null {
  if (end === 'none') return false;
  if (end === null) return null;
  return side === 'long' ? trigger <= end + end / ROOM : trigger >= end - end / ROOM;
}

export function stopWorth(trade: Pick<CoveredTrade, 'side' | 'end'>, stop: Pick<StandingExit, 'trigger' | 'limit' | 'ours'>): StopWorth {
  if (stop.ours) return 'server';
  if (stop.limit) return 'limit';
  const late = forcedFirst(trade, stop.trigger);
  return late === null ? 'unsure' : late ? 'late' : 'counts';
}

export interface ExitPart<T> {
  readonly exit: T;
  /** What it closes of the trade: never more than those the price meets before it left open. */
  readonly size: Amount;
}

/** Exits in the order the price meets them, each with what it really closes, and what none of them closes. */
export function closedBy<T extends StandingExit>(
  { side, size }: Pick<CoveredTrade, 'side' | 'size'>,
  kind: 'stop' | 'target',
  exits: readonly T[],
): { readonly parts: readonly ExitPart<T>[]; readonly bare: Amount } {
  const falls = (side === 'long') === (kind === 'stop');
  const parts: ExitPart<T>[] = [];
  let bare = size;
  for (const exit of [...exits].sort((a, b) => (falls ? compare(b.trigger, a.trigger) : compare(a.trigger, b.trigger)))) {
    if (bare <= ZERO) break;
    const closes = exit.size > ZERO ? min(exit.size, bare) : bare;
    parts.push({ exit, size: closes });
    bare = sub(bare, closes);
  }
  return { parts, bare };
}

export interface StopsCover<T> {
  readonly kind: 'whole' | 'part' | 'none';
  readonly covered: Amount;
  /** What no stop that counts would close. */
  readonly bare: Amount;
  /** The stops that count, the one the price meets first in front. */
  readonly parts: readonly ExitPart<T>[];
  /** Those that stand there and don't count, and why. */
  readonly weak: readonly { readonly exit: T; readonly worth: Exclude<StopWorth, 'counts'> }[];
}

export function coverOfStops<T extends StandingExit>(trade: CoveredTrade, stops: readonly T[]): StopsCover<T> {
  const counting: T[] = [];
  const weak: { exit: T; worth: Exclude<StopWorth, 'counts'> }[] = [];
  for (const exit of stops) {
    const worth = stopWorth(trade, exit);
    if (worth === 'counts') counting.push(exit);
    else weak.push({ exit, worth });
  }
  const { parts, bare } = closedBy(trade, 'stop', counting);
  const covered = parts.reduce((sum, { size }) => add(sum, size), ZERO);
  return { kind: bare <= ZERO ? 'whole' : covered > ZERO ? 'part' : 'none', covered, bare, parts, weak };
}

/** An order as either side writes it: the service in exact amounts, the app in text. */
interface AnyOrder {
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly reduceOnly: boolean;
  readonly waitsForEntry?: boolean | undefined;
  readonly trigger?: { readonly role: string; readonly state: string } | null | undefined;
}

/** Whether an order is an exit of this trade that stands now (`exitProtectsNow`). */
export function standsAsExit(
  trade: { readonly symbol: string; readonly side: PositionSide },
  order: AnyOrder,
  role: 'stop_loss' | 'take_profit',
): boolean {
  return (
    order.symbol === trade.symbol &&
    order.side === (trade.side === 'long' ? 'sell' : 'buy') &&
    exitProtectsNow(order) &&
    order.trigger?.role === role
  );
}
