/**
 * What may leave trading while every open trade still reaches its stop before a forced close. Its one rule is the judge of "Can I walk away?":
 * the most that may leave is the largest amount after which he still says "You can go". A trade without a stop, or an order that can still open
 * one, holds back what it may lose at the most and nothing beyond that. What the exchange lets go is no answer, because it only asks whether the
 * trades hold now. Nothing here reads or sends anything.
 */
import type { PublicAccount, PublicOrder } from '@intafaced/account-reader';
import type { Doubt, Missing, Reason } from './night/answer.js';
import { factsOf, outright, type Facts, type Open, type Sight } from './night/facts.js';
import { judge, nothingMissing, opening, roomOf, WITH_FEE, type How, type Judged } from './night/judge.js';
import {
  abs,
  div,
  max,
  maintenance,
  min,
  mul,
  must,
  ONE,
  parse,
  shortName,
  sum,
  toStep,
  type Amount,
  type MarketId,
} from './night/sums.js';
import { hoursOf } from './night/rows.js';
import { usd } from './night/words.js';
import { feeOf, holdShare } from './night/worst.js';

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
  /** What stays because of one trade or one market's waiting orders, the largest first. Empty where the exchange itself sets the limit. */
  readonly kept: readonly Kept[];
  /** The one stop that would let the most leave. */
  readonly next: NextStop | null;
}
export interface Kept {
  readonly what: 'trade' | 'order';
  readonly market: MarketId;
  /** The most it may lose. */
  readonly amount: Amount;
  /** "Your BTC trade has no stop loss, so up to $596.54 stays behind it." */
  readonly words: string;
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

/** A price has no top. So a trade that loses when it rises holds back what it takes to live through twice the price. */
const TWICE = 2n;
const BARE: Readonly<Partial<Record<Missing, (guard: string) => string>>> = {
  'no stop': (guard) => `has no ${guard}`,
  'small stop': (guard) => `has a ${guard} for only a part of it`,
  'limit stop': (guard) => `has a ${guard} that may never fill`,
  'unsure stop': (guard) => `can lose its ${guard} when a target fills`,
};
const cents = (a: Amount): Amount => ((a + CENT - 1n) / CENT) * CENT;

/** What an open trade may take from here when nothing stops it: its loss, what it pays until then, and what the exchange wants kept for it there. */
function mayLose({ look }: Sight, facts: Facts, { market, dir, size }: Open): Amount | null {
  const [rules, price] = [look.market(market), look.live(market)];
  if (rules === null || price === null) return null;
  const { mark, index, funding } = price;
  const [worst, dearest] = [dir === 1 ? ZERO : mul(TWICE * mark, ONE + BEYOND, 'ceil'), max(mark, index)];
  const paid = mul(mul(size, max(dearest, worst), 'ceil'), holdShare(funding, dir, hoursOf(facts)) + feeOf(rules), 'ceil');
  if (dir === 1) return mul(size, mark, 'ceil') + paid;
  return mul(size, worst - mark, 'ceil') + maintenance(rules, mul(size, worst, 'ceil')) + paid;
}

/**
 * What an order may lose once it has filled: a bought coin all it cost, a sold one what twice its price costs. In a market with an open trade the
 * larger trade may need more margin, so that counts whole.
 */
function mayCost(sight: Sight, order: PublicOrder, open: Open | undefined): Amount | null {
  const { coin, side, size, price, trigger } = order;
  const [rules, mark] = [sight.look.market(coin), sight.look.mark(coin)];
  const at = max(price, trigger ?? ZERO);
  const margin = (value: Amount): Amount => (open === undefined || rules === null ? ZERO : maintenance(rules, value + TWICE * open.value));
  if (side === 'buy')
    return open !== undefined && rules === null ? null : mul(mul(size, at, 'ceil'), WITH_FEE, 'ceil') + margin(mul(size, at));
  if (rules === null || mark === null) return null;
  const worst = mul(TWICE * max(at, mark), ONE + BEYOND, 'ceil');
  // It may fill at its own price or, once triggered, as low as its limit.
  const sold = price > ZERO && trigger !== null ? min(price, trigger) : at;
  return (
    mul(size, worst - sold, 'ceil') +
    maintenance(rules, mul(size, worst, 'ceil')) +
    margin(mul(size, worst)) +
    mul(mul(size, worst), WITH_FEE - ONE, 'ceil')
  );
}

interface Ready {
  /** The account with what may be lost already gone from it, so that nothing is missing any more. */
  readonly sight: Sight;
  readonly facts: Facts;
  readonly kept: readonly Kept[];
  /** Where nothing open shares the account's money: what is left of it. Null: the trades themselves say how much there is. */
  readonly left: Amount | null;
}
type Readied = Ready | { readonly amount: Amount | null; readonly reason: Reason<Missing | Doubt> | null; readonly kept: readonly Kept[] };

const isApart = ({ terms }: PublicAccount, { market, shared }: Open): boolean =>
  !shared || (terms.marginMode !== 'one for all' && market.includes(':'));

/**
 * The same account, ready to be asked how much may leave. A trade without a stop is gone from it with all it can lose, one with margin of its own
 * goes with that margin, and each order that can open something is paid for as if it had lost everything.
 */
function readied(sight: Sight, { answer }: Judged, facts: Facts): Readied {
  if (answer.is === 'cant tell') return { amount: null, reason: answer.doubts[0] ?? null, kept: [] };
  if (answer.is !== 'not yet') return { sight, facts, kept: [], left: null };
  const kept: Kept[] = [];
  const settled = new Set<string>();
  let { account } = sight;
  let aside = ZERO;
  for (const { what, market } of answer.why) {
    const open = facts.positions.find((one) => one.market === market);
    const words = BARE[what];
    // The one order that waits in its market names that market a second time, and the trade is gone from the account only once.
    if (open === undefined || market === null || settled.has(market)) continue;
    const coin = shortName(market);
    const apart = isApart(account, open);
    const amount = apart ? ZERO : mayLose(sight, facts, open);
    if (!apart && (words === undefined || amount === null)) continue;
    // Dollars are read without the open profit, a list's worth with it. With margin of its own it can only lose that.
    if (account.terms.marginMode === 'one for all') aside += apart ? open.margin - open.profit : must(amount) - open.profit;
    else aside += must(amount);
    account = {
      ...account,
      places: account.places.map((x) => ({ ...x, positions: x.positions.filter((p) => p.coin !== market) })),
      orders: account.orders.filter((o) => o.coin !== market || !o.closesOnly),
    };
    settled.add(market);
    if (apart || words === undefined || amount === null) continue;
    const long = open.dir === 1;
    kept.push({
      what: 'trade',
      market,
      amount: cents(amount),
      words: `Your ${coin} trade ${words('stop loss')}, so up to ${usd(cents(amount))} stays behind it${long ? '' : ' in case the price doubles'}.`,
    });
  }

  // What is worked off in pieces may still cost what a waiting order of that size would. Its pieces go at the market, at most this far from the price now.
  const works = facts.works.filter(({ rest }) => rest !== undefined);
  for (const { id, market, rest } of works) {
    const mark = sight.look.mark(market);
    const { side, size } = must(rest);
    const order: PublicOrder = {
      id,
      coin: market,
      side,
      kind: 'limit',
      size,
      price: mark === null ? ZERO : mul(mark, side === 'buy' ? ONE + BEYOND : ONE - BEYOND),
      trigger: null,
      triggersLimit: false,
      closesOnly: false,
      placedAtMs: account.atMs,
    };
    const amount =
      mark === null
        ? null
        : mayCost(
            sight,
            order,
            facts.positions.find((one) => one.market === market),
          );
    if (amount === null) return { amount: ZERO, reason: answer.why.find(({ what }) => what === 'works') ?? null, kept: [] };
    aside += amount;
    kept.push({
      what: 'order',
      market,
      amount: cents(amount),
      words: `Your ${shortName(market)} order is still being worked, so up to ${usd(cents(amount))} stays behind it${side === 'buy' ? '' : ' in case the price doubles'}.`,
    });
  }
  const counted = works.length === facts.works.length;
  if (counted) account = { ...account, slicedOrders: account.slicedOrders.filter(({ closesOnly }) => closesOnly) };

  const opens = opening(facts);
  const against = (o: PublicOrder): boolean =>
    account.places.some(({ positions }) => positions.some((p) => p.coin === o.coin && (p.side === 'long') === (o.side === 'sell')));
  for (const [i, { coin, side }] of opens.entries()) {
    const all = opens.filter((o) => o.coin === coin && o.side === side);
    if (all[0] !== opens[i]) continue;
    const each = all.map((o) =>
      mayCost(
        sight,
        o,
        facts.positions.find(({ market }) => market === coin),
      ),
    );
    if (each.includes(null)) return { amount: ZERO, reason: answer.why.find(({ what }) => what === 'opens') ?? null, kept: [] };
    const amount = sum(each.map(must));
    aside += amount;
    const [who, them] =
      all.length === 1
        ? [`waiting ${shortName(coin)} order can open a trade`, 'it']
        : [`${all.length} waiting ${shortName(coin)} orders can open trades`, 'them'];
    kept.push({
      what: 'order',
      market: coin,
      amount: cents(amount),
      words: `Your ${who}, so up to ${usd(cents(amount))} stays behind ${them}${side === 'buy' ? '' : ' in case the price doubles'}.`,
    });
  }
  account = {
    ...account,
    // One that sells what is open can still fill before its stop does.
    orders: account.orders.flatMap((o) => (!opens.includes(o) ? [o] : against(o) ? [{ ...o, closesOnly: true }] : [])),
  };
  kept.sort((a, b) => (a.amount === b.amount ? 0 : a.amount > b.amount ? -1 : 1));

  const doubt = answer.doubts.find(({ id }) => !settled.has(id.replace(/^(?:book|thin|large|full):/, '')));
  const other = answer.why.find(
    ({ what, market }) =>
      BARE[what] === undefined && what !== 'opens' && !(what === 'works' && counted) && !(market !== null && settled.has(market)),
  );
  if (other !== undefined) return { amount: ZERO, reason: other, kept: [] };
  if (doubt !== undefined) return { amount: null, reason: doubt, kept: [] };

  const then: Sight = { ...sight, account: without(account, aside) };
  const now = factsOf(then);
  if (!nothingMissing(now)) return { amount: ZERO, reason: answer.why[0] ?? null, kept };
  return { sight: then, facts: now, kept, left: now.positions.some((one) => !isApart(account, one)) ? null : leftOf(then.account, now) };
}
/** The money of the account that no trade shares. What a waiting order for a coin costs can be gone at any moment, so it counts as paid here too. */
function leftOf({ terms, places, orders }: PublicAccount, facts: Facts): Amount {
  if (terms.marginMode !== 'one for all') return max(ZERO, places.find(({ list }) => list === '')?.equity ?? ZERO);
  const buys = orders.filter((o) => !o.closesOnly && o.side === 'buy' && outright(o.coin));
  const paid = sum(buys.map(({ size, price }) => mul(mul(size, price, 'ceil'), WITH_FEE, 'ceil')));
  return max(ZERO, (terms.dollars ?? ZERO) - paid - sum(facts.positions.map(({ margin, profit }) => margin - profit)));
}

/**
 * The largest whole cent up to `limit` that may leave, of an account where nothing is missing. What leaves is missing behind the trades to the cent, so
 * their room is the answer. It is asked once more with the money gone, and where that says no, the search finds the most that holds.
 */
function mostOf({ sight, facts, left }: Ready, limit: Amount): Amount {
  const room = left ?? roomOf(facts);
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
  readonly held: 'free' | 'trades' | 'missing' | 'small';
}
function mostBy(ready: Ready, way: Way): Most {
  const free = must(way.free);
  const limit = floorCents(way.most === null ? free : min(free, way.most));
  const amount = mostOf(ready, limit);
  const trades = ready.kept.length > 0 ? 'missing' : 'trades';
  if (amount <= way.fee || (way.least !== null && amount < way.least))
    return { amount: ZERO, held: amount < limit || ready.kept.length > 0 ? trades : 'small' };
  return { amount, held: amount < limit ? trades : 'free' };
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
  const judged = judge(facts, { worstDay });
  const { answer, repairs } = judged;
  const ready = readied(sight, judged, facts);
  const none = { next: null, reason: null, kept: [] } as const;
  if (way.free === null || ('amount' in ready && ready.amount === null))
    return {
      ...none,
      amount: null,
      arrives: null,
      held: 'unread',
      reason: 'amount' in ready && ready.amount === null ? ready.reason : null,
    };
  /** What could leave with this stop. Null: something else would still be missing, or it frees too little. */
  const after = ({ market, price, first }: Pick<NextStop, 'market' | 'price' | 'first'>, now: Amount): NextStop | null => {
    const later: Sight = { ...sight, account: withStop(sight.account, market, price) };
    const then = factsOf(later);
    const than = then.doubts.length > 0 ? null : readied(later, judge(then), then);
    if (than === null || 'amount' in than) return null;
    const { amount } = mostBy(than, way);
    const more = max(ZERO, amount - way.fee) - now;
    return more >= worth ? { market, price, first, amount, more } : null;
  };
  const best = (all: readonly (NextStop | null)[]): NextStop | null =>
    all.reduce((most, one) => (one !== null && (most === null || one.more > most.more) ? one : most), null);

  const { amount, held } = 'amount' in ready ? { amount: ZERO, held: 'missing' as const } : mostBy(ready, way);
  const arrives = max(ZERO, amount - way.fee);
  const firsts = answer.why.flatMap(({ market, price, each }) => {
    const fix = market === null || price == null || each != null ? undefined : repairs.get(market);
    return market === null || fix === undefined ? [] : [after({ market, price: fix.price, first: true }, arrives)];
  });
  if (held === 'missing')
    return {
      amount,
      arrives,
      held,
      reason: ('amount' in ready ? ready.reason : answer.why[0]) ?? null,
      kept: ready.kept,
      next: best(firsts),
    };
  if (held !== 'trades') return { ...none, amount, arrives, held };
  const nearest = answer.rows.map((row) => {
    const price = nearer(sight, row);
    return price === null ? null : after({ market: row.market, price, first: false }, arrives);
  });
  return { ...none, amount, arrives, held, next: best(nearest) };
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
    over: out - mostOf({ sight, facts, kept: [], left: null }, floorCents(out)),
    late: then?.market == null ? null : { market: then.market, stop: stop == null ? null : parse(stop) },
  };
}

/** For whoever moves the money, in the moment before it leaves: the same rule, asked for this one amount. */
export function mayLeave(sight: Sight, way: Way, out: Amount): boolean {
  if (out <= way.fee || way.free === null || out > way.free) return false;
  if ((way.most !== null && out > way.most) || (way.least !== null && out < way.least)) return false;
  const facts = factsOf(sight);
  const ready = readied(sight, judge(facts), facts);
  return !('amount' in ready) && (ready.left === null || out <= ready.left) && holds(ready.sight, out);
}
