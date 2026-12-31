/**
 * What may leave trading while every open trade still reaches its stop before a forced close. Its one rule is the judge of "Can I walk away?":
 * the most that may leave is the largest amount after which he still says "You can go". What the exchange lets go is no answer, because it only
 * asks whether the trades hold now. Nothing here reads or sends anything.
 */
import type { PublicAccount, PublicOrder } from '@intafaced/account-reader';
import type { Doubt, Missing, Reason } from './night/answer.js';
import { factsOf, type Facts, type Sight } from './night/facts.js';
import { judge, nothingMissing, roomOf, type How, type Judged } from './night/judge.js';
import { abs, div, max, min, mul, must, ONE, parse, toStep, type Amount, type MarketId } from './night/sums.js';

const CENT = parse('0.01');
const ZERO: Amount = 0n;
/** A stop at the market takes at the most ten percent beyond its price. */
const BEYOND = parse('0.1');
/** Nearer to the price than this a stop goes off in an ordinary hour, so none is offered. */
const NEAREST = parse('0.01');

/** What the exchange says about taking money out. */
export interface Way {
  /** What it lets go now. Null: not read. */
  readonly free: Amount | null;
  /** Taken from what leaves. */
  readonly fee: Amount;
  /** Null: it names none. */
  readonly least: Amount | null;
  readonly most: Amount | null;
}
export interface NextStop {
  readonly market: MarketId;
  readonly price: Amount;
  /** The trade has no stop for all of it yet. Otherwise its stop moves nearer. */
  readonly first: boolean;
  /** What could leave then, and how much more of it would arrive than now. */
  readonly amount: Amount;
  readonly more: Amount;
}
export interface Leaves {
  /** The most that may leave, in whole cents. Null: nobody can tell. */
  readonly amount: Amount | null;
  /** What of it arrives after the fee. */
  readonly arrives: Amount | null;
  /** What holds back the rest. `free`: the exchange itself. `trades`: their way to their stops. `small`: less than one withdrawal takes. */
  readonly held: 'free' | 'trades' | 'missing' | 'small' | 'unread';
  /** Where a trade isn't ready, or something can't be read: the judge's own words. */
  readonly reason: Reason<Missing | Doubt> | null;
  /** The one stop that would let the most leave. */
  readonly next: NextStop | null;
}

const floorCents = (a: Amount): Amount => (a <= ZERO ? ZERO : (a / CENT) * CENT);

/** The account after `out` has left. Money leaves the exchange's main list, or the one balance of an account that shares it. */
export function without(account: PublicAccount, out: Amount): PublicAccount {
  const { terms } = account;
  if (terms.marginMode === 'one for all')
    return { ...account, terms: { ...terms, dollars: terms.dollars === null ? null : terms.dollars - out } };
  return { ...account, places: account.places.map((x) => (x.list === '' ? { ...x, equity: x.equity - out } : x)) };
}

/** The account with one stop at the market for all of this trade, and none of the stops it had. */
export function withStop(account: PublicAccount, market: MarketId, price: Amount): PublicAccount {
  const trade = account.places.flatMap(({ positions }) => positions).find(({ coin }) => coin === market);
  if (trade === undefined) return account;
  const side = trade.side === 'long' ? 'sell' : 'buy';
  const others = account.orders.filter((o) => !(o.coin === market && o.side === side && o.kind === 'stop' && o.closesOnly));
  const stop: PublicOrder = {
    id: 'the next stop',
    coin: market,
    side,
    kind: 'stop',
    size: ZERO,
    price: mul(price, trade.side === 'long' ? ONE - BEYOND : ONE + BEYOND),
    trigger: price,
    triggersLimit: false,
    closesOnly: true,
    // Later than every other: it hangs on none of them.
    placedAtMs: account.atMs,
  };
  return { ...account, orders: [...others, stop] };
}

/**
 * Whether nothing would be missing after `out` has left. The exchange still shows the forced closes of now, so the judge doubts his own of then.
 * That doubt is ours: only what is missing counts.
 */
const holds = (sight: Sight, out: Amount): boolean => nothingMissing(factsOf({ ...sight, account: without(sight.account, out) }));

/**
 * The largest whole cent up to `limit` that may leave, of an account where nothing is missing. What leaves is missing behind the trades to the cent, so
 * their room is the answer. It is asked once more with the money gone, and where that says no, the search finds the most that holds.
 */
function mostOf(sight: Sight, facts: Facts, limit: Amount): Amount {
  const room = roomOf(facts);
  const top = floorCents(room === null ? limit : min(limit, room));
  if (top === ZERO || holds(sight, top)) return top;
  let [low, high] = [ZERO, top / CENT];
  while (high - low > 1n) {
    const middle = (low + high) / 2n;
    if (holds(sight, middle * CENT)) low = middle;
    else high = middle;
  }
  return low * CENT;
}

interface Most {
  readonly amount: Amount;
  readonly held: 'free' | 'trades' | 'small';
}
function mostBy(sight: Sight, facts: Facts, way: Way): Most {
  const free = must(way.free);
  const limit = floorCents(way.most === null ? free : min(free, way.most));
  const amount = mostOf(sight, facts, limit);
  if (amount <= way.fee || (way.least !== null && amount < way.least)) return { amount: ZERO, held: amount < limit ? 'trades' : 'small' };
  return { amount, held: amount < limit ? 'trades' : 'free' };
}

/** Of a trade with a stop: the price halfway between that stop and the price now. Null: that would be too near. */
function nearer(sight: Sight, row: Judged['answer']['rows'][number]): Amount | null {
  const rules = sight.look.market(row.market);
  if (rules === null || row.stop === null) return null;
  const [mark, stop] = [parse(row.mark), parse(row.stop)];
  const price = toStep(rules, (mark + stop) / 2n, row.side === 'long' ? 'down' : 'up');
  return price > ZERO && div(abs(mark - price), mark) >= NEAREST ? price : null;
}

export interface Ask {
  /** A stop that frees less than this isn't named. */
  readonly worth?: Amount;
  /** The worst day of each market in the past year. With it the first stop of a trade is the one the app offers everywhere. */
  readonly worstDay?: How['worstDay'];
}
export function leaves(sight: Sight, way: Way, { worth = parse('50'), worstDay = null }: Ask = {}): Leaves {
  const facts = factsOf(sight);
  const { answer, repairs } = judge(facts, { worstDay });
  const none = { next: null, reason: null } as const;
  if (answer.is === 'cant tell') return { ...none, amount: null, arrives: null, held: 'unread', reason: answer.doubts[0] ?? null };
  if (way.free === null) return { ...none, amount: null, arrives: null, held: 'unread' };
  /** What could leave with this stop. Null: something else would still be missing, or it frees too little. */
  const after = ({ market, price, first }: Pick<NextStop, 'market' | 'price' | 'first'>, now: Amount): NextStop | null => {
    const later: Sight = { ...sight, account: withStop(sight.account, market, price) };
    const then = factsOf(later);
    if (then.doubts.length > 0 || !nothingMissing(then)) return null;
    const { amount } = mostBy(later, then, way);
    const more = max(ZERO, amount - way.fee) - now;
    return more >= worth ? { market, price, first, amount, more } : null;
  };

  if (answer.is === 'not yet') {
    const reason = must(answer.why[0]);
    const fix = reason.market === null ? undefined : repairs.get(reason.market);
    const named = reason.price == null || reason.each != null ? undefined : fix;
    const next =
      reason.market === null || named === undefined ? null : after({ market: reason.market, price: named.price, first: true }, ZERO);
    return { amount: ZERO, arrives: ZERO, held: 'missing', reason, next };
  }

  const { amount, held } = mostBy(sight, facts, way);
  const arrives = max(ZERO, amount - way.fee);
  let next: NextStop | null = null;
  if (held === 'trades') {
    for (const row of answer.rows) {
      const price = nearer(sight, row);
      const one = price === null ? null : after({ market: row.market, price, first: false }, arrives);
      if (one !== null && (next === null || one.more > next.more)) next = one;
    }
  }
  return { amount, arrives, held, reason: null, next };
}

/** What an amount that leaves does to the open trades. */
export type Leaving =
  /** Every one still reaches its stop, or none is open. */
  | { readonly is: 'holds'; readonly open: boolean }
  /** More than they can spare. `late`: whose stop would come after the forced close. Null: each alone is in time, and not all of them at once. */
  | { readonly is: 'breaks'; readonly over: Amount; readonly late: { readonly market: MarketId; readonly stop: Amount | null } | null }
  /** One of them isn't safe already now. */
  | { readonly is: 'missing' }
  | { readonly is: 'unread' };
export function leaving(sight: Sight, out: Amount): Leaving {
  const facts = factsOf(sight);
  const { answer } = judge(facts);
  if (answer.is === 'cant tell') return { is: 'unread' };
  if (answer.is === 'not yet') return { is: 'missing' };
  if (holds(sight, out)) return { is: 'holds', open: answer.is === 'go' };
  const then = judge(factsOf({ ...sight, account: without(sight.account, out) })).answer.why.find(({ what }) => what === 'late stop');
  const stop = answer.rows.find(({ market }) => market === then?.market)?.stop;
  return {
    is: 'breaks',
    over: out - mostOf(sight, facts, floorCents(out)),
    late: then?.market == null ? null : { market: then.market, stop: stop == null ? null : parse(stop) },
  };
}

/** For whoever moves the money, in the moment before it leaves: the same rule, asked for this one amount. */
export function mayLeave(sight: Sight, way: Way, out: Amount): boolean {
  if (out <= way.fee || way.free === null || out > way.free) return false;
  if ((way.most !== null && out > way.most) || (way.least !== null && out < way.least)) return false;
  const { is } = judge(factsOf(sight)).answer;
  return (is === 'go' || is === 'empty') && holds(sight, out);
}
