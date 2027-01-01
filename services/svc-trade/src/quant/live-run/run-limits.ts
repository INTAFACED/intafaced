import {
  add,
  compare,
  div,
  formatAmount,
  isNegative,
  mul,
  parseAmount,
  SCALE,
  sub,
  ZERO,
  type Amount,
} from '@intafaced/ledger-client/money';
import { isStopFirst } from '@intafaced/venue-contracts';

/** What a run may do at most. Every one of them is set before it trades, and only the person can raise one. */
export interface RunLimits {
  /** In dollars, counted at the worst price the order may take. */
  readonly maxOrder: Amount;
  /** Everything the run holds open, in dollars. Nothing is netted. */
  readonly maxOpen: Amount;
  /** Everything it holds open against what its account is worth. */
  readonly maxLeverage: Amount;
  readonly dailyLoss: Amount;
  readonly totalLoss: Amount;
  readonly ordersPerMinute: number;
  readonly markets: readonly string[];
}
/** In place of a list of markets: every one the exchange has. */
export const EVERY_MARKET = '*';
export const allowsMarket = ({ markets }: Pick<RunLimits, 'markets'>, symbol: string): boolean =>
  markets.includes(EVERY_MARKET) || markets.includes(symbol);

const AMOUNTS = ['maxOrder', 'maxOpen', 'maxLeverage', 'dailyLoss', 'totalLoss'] as const;

const least = (a: Amount, b: Amount): Amount => (compare(a, b) < 0 ? a : b);
const most = (a: Amount, b: Amount): Amount => (compare(a, b) > 0 ? a : b);

export const sameLimits = (a: RunLimits, b: RunLimits): boolean => !raises(a, b) && !raises(b, a);

/** Whether `to` lets the run do anything that `now` doesn't. */
export const raises = (now: RunLimits, to: RunLimits): boolean =>
  AMOUNTS.some((name) => compare(to[name], now[name]) > 0) ||
  to.ordersPerMinute > now.ordersPerMinute ||
  to.markets.some((market) => !allowsMarket(now, market));

/** What holds from this moment on: of each limit the tighter one. */
export const tighter = (now: RunLimits, to: RunLimits): RunLimits => ({
  maxOrder: least(now.maxOrder, to.maxOrder),
  maxOpen: least(now.maxOpen, to.maxOpen),
  maxLeverage: least(now.maxLeverage, to.maxLeverage),
  dailyLoss: least(now.dailyLoss, to.dailyLoss),
  totalLoss: least(now.totalLoss, to.totalLoss),
  ordersPerMinute: Math.min(now.ordersPerMinute, to.ordersPerMinute),
  markets: now.markets.includes(EVERY_MARKET) ? to.markets : now.markets.filter((market) => allowsMarket(to, market)),
});

/** `unsaid`: the exchange doesn't say what it would lend there. `not_copied`: a stop wouldn't surely come first there, however small the trade is. */
export type Free = Amount | 'unsaid' | 'not_copied';

/** Something that uses room: an open position, or an order nobody knows the end of yet. `lossAtStop`: what it can still lose down to its stop. */
export interface Exposure {
  readonly symbol: string;
  readonly notional: Amount;
  readonly lossAtStop: Amount;
  /** The stop that `lossAtStop` counts down to. Left out: it has none, or nobody can say. */
  readonly stop?: { readonly isLong: boolean; readonly size: Amount; readonly at: Amount };
  /** Money that stands behind this alone and behind nothing else, with what it made. Left out: it shares the account with every other such one. */
  readonly setAside?: Amount;
  /** The largest leverage the exchange offers on its market. Left out: nobody knows it, so all of its worth has to stay behind it. */
  readonly marketLeverage?: Amount;
}

export interface RunFigures {
  readonly equity: Amount;
  /** What it made today and since it began, with what is open at the price of now. Below zero: lost. */
  readonly day: Amount;
  readonly total: Amount;
  /** A copied trader: its person named one amount for all of it, and heard beforehand how it would have gone by that one. So no single day ends it. */
  readonly hasNoDay?: boolean;
  readonly open: readonly Exposure[];
}

export interface PersonFigures {
  /** What the person set for a whole day. Null: they set none. */
  readonly limit: Amount | null;
  /** It was reached today, so nothing opens until the day turns, also when a price came back since. */
  readonly reached: boolean;
  /** Everything of theirs together: what they trade by hand and every run. */
  readonly day: Amount;
  /** What the open positions of all runs can still lose down to their stops. */
  readonly lossAtStops: Amount;
}

/** Orders let through whose end nobody has read yet. They count as if each had filled and gone to its stop. */
export interface Reserved {
  readonly ofRun: readonly Exposure[];
  readonly ofPerson: Amount;
  readonly lastMinute: number;
}

export interface Opening extends Exposure {
  readonly marketLeverage: Amount;
  /** How much the run may hold in one market, in dollars. Left out: only `maxOpen` holds. */
  readonly mostInMarket?: Amount;
  /** Only its own money would stand behind it: the price at which the exchange then closes it by force (`forcedCloseAlone`). Null: all of the account does. */
  readonly alone: { readonly reference: Amount; readonly stop: Amount; readonly forcedAt: Amount | null } | null;
  /** Only of a copied trader: what it takes of the copy's own money, and what of that is free there (`copy-money.ts`). Left out: it is no copy. */
  readonly ownMoney?: { readonly takes: Amount; readonly free: Free };
}

export type LimitCode =
  'market' | 'order' | 'open' | 'leverage' | 'margin' | 'pace' | 'daily_loss' | 'total_loss' | 'person_daily_loss' | 'person_day_over';

export interface LimitRefusal {
  readonly limit: LimitCode;
  readonly message: string;
}

const lost = (result: Amount): Amount => (isNegative(result) ? sub(ZERO, result) : ZERO);
const totalOf = (all: readonly Exposure[], of: 'notional' | 'lossAtStop'): Amount => all.reduce((sum, one) => add(sum, one[of]), ZERO);
const HUNDREDTH = SCALE / 100n;
/**
 * Two decimals, only for reading: the exact amounts decide. What an order asks for goes up, and what is allowed or left goes down, so an order that was
 * refused for its size never reads as one that fits.
 */
function shown(value: Amount, side: 'up' | 'down'): Amount {
  const down = value - (value % HUNDREDTH);
  return side === 'up' && down !== value ? add(down, HUNDREDTH) : down;
}
/** Whole dollars, or dollars and cents: "$40", "$4.20". */
export function dollars(value: Amount, side: 'up' | 'down'): string {
  const said = formatAmount(shown(value, side));
  return `$${/\.\d$/.test(said) ? `${said}0` : said}`;
}
/** A price keeps every digit: a cent is far too coarse for a coin that costs less than one. */
const priceOf = (value: Amount): string => `$${formatAmount(value)}`;
const room = (limit: Amount, used: Amount): Amount => most(sub(limit, used), ZERO);

const ONE = parseAmount('1');
/**
 * What all of these can lose where each goes down to the farthest stop in its own market. The parts of one trade have stops of their own, and the exchange
 * knows only the whole: it can close all of it by force before the stop of the part that was opened last.
 */
function lossAtFarthest(all: readonly Exposure[]): Amount {
  const farthest = new Map<string, Amount>();
  for (const { symbol, stop } of all) {
    const far = farthest.get(symbol);
    if (stop && (far === undefined || compare(stop.at, far) < 0 === stop.isLong)) farthest.set(symbol, stop.at);
  }
  return all.reduce((sum, { symbol, stop, lossAtStop: loss }) => {
    const far = farthest.get(symbol);
    const further = stop && far !== undefined ? mul(stop.size, stop.isLong ? sub(stop.at, far) : sub(far, stop.at), 'ceil') : ZERO;
    return add(sum, add(loss, further));
  }, ZERO);
}
/**
 * Whether what shares the account still has enough behind it once every one of its stops was met, so that a stop always comes before the exchange
 * closes by force. The exchange does that at half of what the largest leverage of a market asks for, and here all of it stays. Money that is set
 * aside for one position, and what that one made, is behind none of the others.
 */
function sharedHolds(equity: Amount, all: readonly Exposure[]): boolean {
  const shared = all.filter((one) => one.setAside === undefined);
  if (shared.length === 0) return true;
  const behind = all.reduce((left, one) => sub(left, one.setAside ?? ZERO), equity);
  const kept = shared.reduce((sum, one) => add(sum, div(one.notional, one.marketLeverage ?? ONE, 'ceil')), ZERO);
  return compare(sub(behind, lossAtFarthest(shared)), kept) >= 0;
}

/** Why this order may not open, or null. Whatever only makes a position smaller is never asked about. */
export function openingRefusal(
  limits: RunLimits,
  { run, person, reserved }: { readonly run: RunFigures; readonly person: PersonFigures; readonly reserved: Reserved },
  order: Opening,
): LimitRefusal | null {
  const refuse = (limit: LimitCode, message: string): LimitRefusal => ({ limit, message });
  if (!allowsMarket(limits, order.symbol)) return refuse('market', `${order.symbol} isn't one of the markets you allowed for it`);
  if (compare(order.notional, limits.maxOrder) > 0)
    return refuse(
      'order',
      `an order of ${dollars(order.notional, 'up')} is more than the ${dollars(limits.maxOrder, 'down')} you allowed for one`,
    );
  if (reserved.lastMinute >= limits.ordersPerMinute)
    return refuse('pace', `${reserved.lastMinute} orders in the last minute, and you allowed ${limits.ordersPerMinute}`);
  const { ownMoney } = order;
  if (ownMoney) {
    const { takes, free } = ownMoney;
    if (free === 'unsaid') return refuse('margin', `the exchange doesn’t say right now what it would lend in ${order.symbol}`);
    if (free === 'not_copied')
      return refuse('margin', `${order.symbol} isn’t copied: the exchange could close a trade there by force before its stop`);
    if (compare(takes, free) > 0)
      return refuse(
        'open',
        `it would take ${dollars(takes, 'up')}, and ${dollars(free, 'down')} of the copy’s own money is free for ${order.symbol}. A copy never borrows any`,
      );
  }
  const open = [...run.open, ...reserved.ofRun];
  const notional = add(totalOf(open, 'notional'), order.notional);
  if (compare(notional, limits.maxOpen) > 0)
    return refuse('open', `${dollars(notional, 'up')} would be open, and you allowed ${dollars(limits.maxOpen, 'down')}`);
  const here = add(
    totalOf(
      open.filter(({ symbol }) => symbol === order.symbol),
      'notional',
    ),
    order.notional,
  );
  if (order.mostInMarket !== undefined && compare(here, order.mostInMarket) > 0)
    return refuse(
      'open',
      `${dollars(here, 'up')} would be open in ${order.symbol}, and you allowed ${dollars(order.mostInMarket, 'down')} in one market`,
    );
  if (compare(run.equity, ZERO) <= 0) return refuse('leverage', 'its account holds no money');
  const leverage = div(notional, run.equity, 'ceil');
  if (compare(leverage, limits.maxLeverage) > 0)
    return refuse(
      'leverage',
      `leverage would be ${formatAmount(shown(leverage, 'up'))}x, and you allowed ${formatAmount(shown(limits.maxLeverage, 'down'))}x`,
    );
  const { alone } = order;
  if (alone && !isStopFirst(alone))
    return refuse(
      'margin',
      `in ${order.symbol} only the money set aside for a trade stands behind it, and the exchange would close it by force ${alone.forcedAt === null ? 'at a price nobody can say' : `at ${priceOf(alone.forcedAt)}`}, too close to its stop at ${priceOf(alone.stop)}: use a closer stop, or less leverage there`,
    );
  if (!sharedHolds(run.equity, [...open, order]))
    return refuse(
      'margin',
      order.setAside === undefined
        ? 'the exchange could close this position before its stop does: use less leverage or a closer stop'
        : `it would set aside ${dollars(order.setAside, 'up')} of the money behind your other positions, and the exchange could close one of them before its stop does`,
    );
  for (const [code, limit, result, word] of [
    ['daily_loss', limits.dailyLoss, run.day, 'today'],
    ['total_loss', limits.totalLoss, run.total, 'in total'],
  ] as const) {
    if (code === 'daily_loss' && run.hasNoDay) continue;
    const used = add(lost(result), totalOf(open, 'lossAtStop'));
    if (compare(order.lossAtStop, room(limit, used)) > 0)
      return refuse(
        code,
        `this trade can lose ${dollars(order.lossAtStop, 'up')}, and ${dollars(room(limit, used), 'down')} is left of the ${dollars(limit, 'down')} you let it lose ${word}`,
      );
  }
  if (person.limit === null) return null;
  if (person.reached) return refuse('person_day_over', `you reached your own limit of ${dollars(person.limit, 'down')} for today`);
  // What was gained elsewhere gives this run no more room than the person's own limit.
  const used = add(add(most(lost(person.day), lost(run.day)), person.lossAtStops), reserved.ofPerson);
  if (compare(order.lossAtStop, room(person.limit, used)) > 0)
    return refuse(
      'person_daily_loss',
      `this trade can lose ${dollars(order.lossAtStop, 'up')}, and ${dollars(room(person.limit, used), 'down')} is left of the ${dollars(person.limit, 'down')} you may lose today with everything you trade`,
    );
  return null;
}

/**
 * What new stops may still lose before the first of the limits is reached, once every stop that stands there has been met. Of a day limit that was
 * reached nothing is left, also when a price came back.
 */
export function roomLeft(
  limits: Pick<RunLimits, 'dailyLoss' | 'totalLoss'>,
  { run, person }: { readonly run: Pick<RunFigures, 'day' | 'total' | 'open' | 'hasNoDay'>; readonly person: PersonFigures },
): Amount {
  const atStops = totalOf(run.open, 'lossAtStop');
  const inAll = room(limits.totalLoss, add(lost(run.total), atStops));
  const own = run.hasNoDay ? inAll : least(room(limits.dailyLoss, add(lost(run.day), atStops)), inAll);
  if (person.limit === null) return own;
  if (person.reached) return ZERO;
  return least(own, room(person.limit, add(most(lost(person.day), lost(run.day)), person.lossAtStops)));
}

/** The largest whole number up to `limit` for which `fits`. Whatever fits, everything smaller does as well. */
export function largestThat(limit: bigint, fits: (count: bigint) => boolean): bigint {
  let [low, high] = [0n, limit];
  while (low < high) {
    const middle = (low + high + 1n) / 2n;
    if (fits(middle)) low = middle;
    else high = middle - 1n;
  }
  return low;
}

const TEN_THOUSAND = parseAmount('10000');

/** What a trade loses when its stop fills at its own price: the way there and the fees of both sides. A price that jumps past the stop loses more. */
export function lossAtStop({
  size,
  from,
  stop,
  feeBps,
}: {
  readonly size: Amount;
  readonly from: Amount;
  readonly stop: Amount;
  readonly feeBps: { readonly entry: Amount; readonly exit: Amount };
}): Amount {
  const away = compare(from, stop) > 0 ? sub(from, stop) : sub(stop, from);
  const fee = (price: Amount, bps: Amount): Amount => div(mul(mul(size, price, 'ceil'), bps, 'ceil'), TEN_THOUSAND, 'ceil');
  return add(mul(size, away, 'ceil'), add(fee(from, feeBps.entry), fee(stop, feeBps.exit)));
}
