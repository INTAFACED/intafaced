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

const AMOUNTS = ['maxOrder', 'maxOpen', 'maxLeverage', 'dailyLoss', 'totalLoss'] as const;

const least = (a: Amount, b: Amount): Amount => (compare(a, b) < 0 ? a : b);
const most = (a: Amount, b: Amount): Amount => (compare(a, b) > 0 ? a : b);

export const sameLimits = (a: RunLimits, b: RunLimits): boolean => !raises(a, b) && !raises(b, a);

/** Whether `to` lets the run do anything that `now` doesn't. */
export const raises = (now: RunLimits, to: RunLimits): boolean =>
  AMOUNTS.some((name) => compare(to[name], now[name]) > 0) ||
  to.ordersPerMinute > now.ordersPerMinute ||
  to.markets.some((market) => !now.markets.includes(market));

/** What holds from this moment on: of each limit the tighter one. */
export const tighter = (now: RunLimits, to: RunLimits): RunLimits => ({
  maxOrder: least(now.maxOrder, to.maxOrder),
  maxOpen: least(now.maxOpen, to.maxOpen),
  maxLeverage: least(now.maxLeverage, to.maxLeverage),
  dailyLoss: least(now.dailyLoss, to.dailyLoss),
  totalLoss: least(now.totalLoss, to.totalLoss),
  ordersPerMinute: Math.min(now.ordersPerMinute, to.ordersPerMinute),
  markets: now.markets.filter((market) => to.markets.includes(market)),
});

/** Something that uses room: an open position, or an order nobody knows the end of yet. `lossAtStop`: what it can still lose down to its stop. */
export interface Exposure {
  readonly symbol: string;
  readonly notional: Amount;
  readonly lossAtStop: Amount;
}

export interface RunFigures {
  readonly equity: Amount;
  /** What it made today and since it began, with what is open at the price of now. Below zero: lost. */
  readonly day: Amount;
  readonly total: Amount;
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
  /** The largest leverage the exchange offers on this market. A stop beyond the exchange's own closing price protects nothing. */
  readonly marketLeverage: Amount;
  /** Only its own money would stand behind it: the price at which the exchange then closes it by force (`forcedCloseAlone`). Null: all of the account does. */
  readonly alone: { readonly reference: Amount; readonly stop: Amount; readonly forcedAt: Amount | null } | null;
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

/** Why this order may not open, or null. Whatever only makes a position smaller is never asked about. */
export function openingRefusal(
  limits: RunLimits,
  { run, person, reserved }: { readonly run: RunFigures; readonly person: PersonFigures; readonly reserved: Reserved },
  order: Opening,
): LimitRefusal | null {
  const refuse = (limit: LimitCode, message: string): LimitRefusal => ({ limit, message });
  if (!limits.markets.includes(order.symbol)) return refuse('market', `${order.symbol} isn't one of the markets you allowed for it`);
  if (compare(order.notional, limits.maxOrder) > 0)
    return refuse(
      'order',
      `an order of ${dollars(order.notional, 'up')} is more than the ${dollars(limits.maxOrder, 'down')} you allowed for one`,
    );
  if (reserved.lastMinute >= limits.ordersPerMinute)
    return refuse('pace', `${reserved.lastMinute} orders in the last minute, and you allowed ${limits.ordersPerMinute}`);
  const open = [...run.open, ...reserved.ofRun];
  const notional = add(totalOf(open, 'notional'), order.notional);
  if (compare(notional, limits.maxOpen) > 0)
    return refuse('open', `${dollars(notional, 'up')} would be open, and you allowed ${dollars(limits.maxOpen, 'down')}`);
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
  const atRisk = add(totalOf(open, 'lossAtStop'), order.lossAtStop);
  if (!alone && compare(sub(run.equity, atRisk), div(notional, order.marketLeverage, 'ceil')) < 0)
    return refuse('margin', 'the exchange could close this position before its stop does: use less leverage or a closer stop');
  for (const [code, limit, result, word] of [
    ['daily_loss', limits.dailyLoss, run.day, 'today'],
    ['total_loss', limits.totalLoss, run.total, 'in total'],
  ] as const) {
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
