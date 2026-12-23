/**
 * The attack on "You can go". An exchange written from its documentation alone, which shares no line with the judge, random accounts of
 * every kind the judge accepts, and prices that try to reach a forced close after a yes. Half of the accounts hold the least money that
 * still gets one. Everything here is plain numbers on purpose: a fault in our exact sums can't hide in the same fault on this side.
 */
import type { PublicAccount, PublicMarketKind, PublicOrder, PublicPlace } from '@intafaced/account-reader';
import type { Answer } from './answer';
import type { Reading } from './index';
import { RUN_BY_OTHERS, factsOf, type Facts, type Sight } from './facts';
import { NONE, judge, type Calls } from './judge';
import { HOUR, parse, type Look, type Rules } from './sums';

export const KINDS = ['person', 'one for all', 'vault', 'sub-account'] as const;
export type Kind = (typeof KINDS)[number];
export const NOW = Date.UTC(2026, 11, 22, 15, 20);

let seed = 1;
const luck = (): number => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
};
const between = (a: number, b: number): number => a + (b - a) * luck();
const pick = <T>(all: readonly T[]): T => all[Math.floor(luck() * all.length)]!;
const yes = (chance: number): boolean => luck() < chance;
const mixed = <T>(all: readonly T[]): T[] =>
  all
    .map((one) => ({ one, at: luck() }))
    .sort((a, b) => a.at - b.at)
    .map(({ one }) => one);
const add = (all: readonly number[]): number => all.reduce((a, b) => a + b, 0);
const exact = (x: number): bigint => parse(x.toFixed(12));

interface Venue {
  tiers: readonly (readonly [from: number, leverage: number])[];
  kind: PublicMarketKind | null;
  dollar: string;
}
const coin = (tiers: Venue['tiers']): Venue => ({ tiers, kind: null, dollar: 'USDC' });
const other = (tiers: Venue['tiers'], kind: PublicMarketKind, dollar = 'USDC'): Venue => ({
  tiers,
  kind,
  dollar,
});
const MARKETS: Readonly<Record<string, Venue>> = {
  BTC: coin([[0, 40], [150e6, 20]]), // prettier-ignore
  ETH: coin([[0, 25], [100e6, 15]]), // prettier-ignore
  DOGE: coin([[0, 10], [20e6, 5]]), // prettier-ignore
  ARB: coin([[0, 10], [3e6, 5]]), // prettier-ignore
  XYZ3: coin([[0, 3]]),
  'xyz:GOLD': other([[0, 25]], 'commodity'),
  'xyz:SP500': other([[0, 50], [5e6, 20]], 'index'), // prettier-ignore
  'xyz:NVDA': other([[0, 20]], 'stock'),
  'cash:TSLA': other([[0, 10]], 'stock', 'USDT'),
  'cash:GOLD': other([[0, 20]], 'commodity', 'USDT'),
  'flx:OIL': other([[0, 20]], 'commodity', 'USDH'),
};
const RULES: ReadonlyMap<string, Rules> = new Map(
  Object.entries(MARKETS).map(([id, { tiers, kind, dollar }]) => [
    id,
    {
      coin: id,
      sizeDecimals: 0,
      steps: tiers.map(([from, maxLeverage]) => ({ from: parse(String(from)), maxLeverage })),
      ownMarginOnly: false,
      takerRate: parse('0.00045'),
      kind,
      money: dollar,
    },
  ]),
);
/** From the documentation: a stop at the market has a slippage tolerance of ten percent. */
export const MOST = 0.1;
const listOf = (id: string): string => (id.includes(':') ? id.split(':')[0]! : '');
/** Documentation, margin tiers: value times half of one over the highest leverage of its tier, less what makes the steps continuous. */
function wanted(id: string, value: number): number {
  let off = 0;
  let rate = 0;
  for (const [from, leverage] of MARKETS[id]!.tiers) {
    if (from > 0 && value <= from) break;
    off += from * (0.5 / leverage - rate);
    rate = 0.5 / leverage;
  }
  return value * rate - off;
}

export interface Held {
  id: string;
  /** Below zero for a short. */
  size: number;
  mark: number;
  entry: number;
  leverage: number;
  shared: boolean;
  /** Set apart for it, open profit left out. */
  own: number;
  funding: number;
  /** The price of other exchanges, where it isn't the mark. */
  index?: number;
  book: (readonly [price: number, size: number])[];
}
export interface Stop {
  id: string;
  at: number;
  size: number;
  whole: boolean;
  worst: number;
  type: 'market' | 'limit' | 'trailing';
  time: number;
  target: { at: number; size: number } | null;
}
/** Another order that closes some of it: a target, a limit, a stop the price has passed. It fills whenever it likes, down to its last price. */
export interface Close {
  id: string;
  kind: 'target' | 'limit' | 'stop';
  at: number;
  size: number;
  worst: number;
  /** One that may also open the other side. */
  opens?: boolean;
}
export class Exchange {
  /** What a pot holds without open profit. */
  cash: Record<string, number> = {};
  held: Held[] = [];
  stops: Stop[] = [];
  closes: Close[] = [];
  buys: { id: string; size: number; price: number }[] = [];
  full: string[] = [];
  hours = 8;
  /** When the dollars were read. */
  dollarsAt = NOW - 1000;
  /** The money of a part that closes stays behind, or leaves with it: the documentation doesn't say. */
  stays = false;

  constructor(readonly kind: Kind) {}

  get shares(): boolean {
    return this.kind === 'one for all';
  }
  /** An account that shares its money has one pot for each kind of dollar, any other one for each list. */
  pot(id: string): string {
    return this.shares ? MARKETS[id]!.dollar : listOf(id);
  }
  profit(p: Held): number {
    return p.size * (p.mark - p.entry);
  }
  behind(p: Held): number {
    return p.own + this.profit(p);
  }
  in(pot: string): Held[] {
    return this.held.filter((p) => p.shared && this.pot(p.id) === pot);
  }
  equity(pot: string): number {
    return (this.cash[pot] ?? 0) + add(this.in(pot).map((p) => this.profit(p)));
  }
  kept(pot: string): number {
    return add(this.in(pot).map((p) => wanted(p.id, Math.abs(p.size) * p.mark)));
  }
  /** Which pots hold less than the exchange wants kept. */
  forced(): string[] {
    const alone = this.held.filter((p) => !p.shared && this.behind(p) < wanted(p.id, Math.abs(p.size) * p.mark)).map(({ id }) => id);
    const pots = new Set(this.held.filter(({ shared }) => shared).map(({ id }) => this.pot(id)));
    return [...alone, ...[...pots].filter((pot) => this.equity(pot) < this.kept(pot)).map((pot) => `all in ${pot || 'main'}`)];
  }
  forcedAt(p: Held): number | null {
    const size = Math.abs(p.size);
    const pot = this.pot(p.id);
    const others = p.shared ? this.kept(pot) - wanted(p.id, size * p.mark) : 0;
    const now = p.shared ? this.equity(pot) : this.behind(p);
    const left = (price: number): number => now + p.size * (price - p.mark) - others - wanted(p.id, size * price);
    if (p.size > 0) {
      if (left(0) >= 0) return null;
      let [low, high] = [0, p.mark * 4];
      for (let i = 0; i < 90; i += 1) {
        const middle = (low + high) / 2;
        if (left(middle) > 0) high = middle;
        else low = middle;
      }
      return high;
    }
    let [low, high] = [p.mark * 1e-3, p.mark * 1e7];
    for (let i = 0; i < 110; i += 1) {
      const middle = Math.sqrt(low * high);
      if (left(middle) > 0) low = middle;
      else high = middle;
    }
    return low;
  }
  /** Where the last of it is closed by a stop that fills for sure, or somebody is rung for it: so far its price goes while it is open. */
  last(p: Held, ring?: number): number {
    const long = p.size > 0;
    // One that hangs on a smaller target goes when that one is hit.
    const hangs = ({ target, size }: Stop): boolean => target !== null && target.size < size;
    const sure = this.stops.filter((x) => x.id === p.id && x.type === 'market' && !hangs(x) && Math.abs(x.worst / x.at - 1) >= 0.099);
    let left = Math.abs(p.size) * (1 - 1e-9);
    for (const { at, size, whole } of sure.sort((a, b) => (long ? b.at - a.at : a.at - b.at))) {
      left -= whole ? left : size;
      if (left <= 0) return at;
    }
    // What no stop covers stays open up to the ring, and without one up to the forced close.
    return long ? p.mark : Math.min(ring ?? Infinity, this.forcedAt(p) ?? p.mark);
  }
  copy(): Exchange {
    const other = new Exchange(this.kind);
    other.cash = { ...this.cash };
    other.held = this.held.map((p) => ({ ...p }));
    other.stops = this.stops.map((x) => ({ ...x }));
    other.closes = this.closes.map((x) => ({ ...x }));
    other.buys = this.buys;
    other.full = this.full;
    other.hours = this.hours;
    return other;
  }

  /** What anybody can read about it. */
  account(): PublicAccount {
    const places = ['cash', 'flx', 'xyz', ''].map((list): PublicPlace => {
      const mine = this.held.filter(({ id }) => listOf(id) === list);
      const profit = add(mine.filter(({ shared }) => shared).map((p) => this.profit(p)));
      return {
        list,
        equity: exact(this.shares ? profit : this.equity(list)),
        positions: mine.map((p) => {
          const at = this.forcedAt(p);
          const value = Math.abs(p.size) * p.mark;
          return {
            coin: p.id,
            side: p.size > 0 ? 'long' : 'short',
            size: exact(Math.abs(p.size)),
            value: exact(value),
            profit: exact(this.profit(p)),
            margin: exact(p.shared ? value / p.leverage : this.behind(p)),
            marginOwn: !p.shared,
            leverage: p.leverage,
            forcedClose: at === null ? null : exact(at),
          };
        }),
      };
    });
    const total =
      this.equity('USDC') + add(this.held.filter((p) => !p.shared && MARKETS[p.id]!.dollar === 'USDC').map((p) => this.behind(p)));
    const run = this.kind === 'vault' || this.kind === 'sub-account';
    return {
      atMs: NOW - 1000,
      places,
      orders: this.orders(),
      slicedOrders: [],
      dollarsAtMs: this.shares ? this.dollarsAt : null,
      terms: {
        role: this.kind === 'vault' || this.kind === 'sub-account' ? this.kind : 'person',
        marginMode: this.shares ? 'one for all' : 'by list',
        tradingKeys: [],
        dollars: this.shares ? exact(total - add(this.held.map((p) => this.profit(p)))) : null,
        loans: 0n,
        subAccountsInUse: run ? null : 0,
        fullMarkets: this.full,
      },
    };
  }
  /** Of a waiting order for a coin. */
  idOf(buy: number): string {
    return String(1000 + buy);
  }
  private orders(): PublicOrder[] {
    const exits = this.stops.flatMap((x, i): PublicOrder[] => {
      const p = this.held.find(({ id }) => id === x.id);
      if (p === undefined) return [];
      const base = { coin: x.id, side: p.size > 0 ? ('sell' as const) : ('buy' as const), closesOnly: true, placedAtMs: x.time };
      const stop: PublicOrder = {
        ...base,
        id: String(i * 2),
        kind: x.type === 'trailing' ? 'unknown' : 'stop',
        size: x.whole ? 0n : exact(x.size),
        price: exact(x.worst),
        trigger: exact(x.at),
        triggersLimit: x.type === 'limit',
      };
      if (x.target === null) return [stop];
      const at = exact(x.target.at);
      return [
        stop,
        { ...base, id: String(i * 2 + 1), kind: 'target', size: exact(x.target.size), price: at, trigger: at, triggersLimit: false },
      ];
    });
    const buys = this.buys.map((x, i): PublicOrder => ({
      id: this.idOf(i),
      coin: x.id,
      side: 'buy',
      kind: 'limit',
      size: exact(x.size),
      price: exact(x.price),
      trigger: null,
      triggersLimit: false,
      closesOnly: false,
      placedAtMs: 1,
    }));
    const closes = this.closes.flatMap((x, i): PublicOrder[] => {
      const p = this.held.find(({ id }) => id === x.id);
      if (p === undefined) return [];
      return [
        {
          id: String(5000 + i),
          coin: x.id,
          side: p.size > 0 ? 'sell' : 'buy',
          kind: x.kind,
          size: exact(x.size),
          price: exact(x.worst),
          trigger: x.kind === 'limit' ? null : exact(x.at),
          triggersLimit: false,
          closesOnly: x.opens !== true,
          placedAtMs: 2,
        },
      ];
    });
    return [...exits, ...closes, ...buys];
  }
  /** One look at it, at any moment. */
  reading(now = NOW): Reading {
    const of = (id: string): Held | undefined => this.held.find((p) => p.id === id);
    const look: Look = {
      now,
      market: (id) => RULES.get(id) ?? null,
      live: (id) => {
        const p = of(id);
        return p === undefined ? null : { mark: exact(p.mark), index: exact(p.index ?? p.mark), funding: exact(p.funding), change: null };
      },
      mark: (id) => look.live(id)?.mark ?? null,
    };
    const book: Sight['book'] = (id) => {
      const levels = of(id)!.book.map(([price, size]) => ({ price: exact(price), size: exact(size) }));
      return { coin: id, atMs: now, bids: levels, asks: levels };
    };
    return { account: { ...this.account(), atMs: now - 1000 }, look, pricedAt: () => now, book };
  }
  facts(): Facts {
    return factsOf({ ...this.reading(), until: NOW + this.hours * HOUR, known: new Set([RUN_BY_OTHERS]) });
  }
  /** Asked the way the page asks. */
  ask(calls: Calls = NONE): Answer {
    return judge(this.facts(), calls, { ears: true }).answer;
  }

  close(p: Held, size: number, price: number): void {
    const all = Math.abs(p.size);
    const way = Math.sign(p.size);
    const fee = (p.id.includes(':') ? 0.0037 : 0.0015) * size * price;
    const won = way * size * (price - p.entry) - fee;
    if (p.shared) {
      const pot = this.pot(p.id);
      this.cash[pot] = (this.cash[pot] ?? 0) + won;
    } else if (this.stays) p.own += won;
    else p.own *= 1 - size / all;
    p.size -= way * size;
    if (Math.abs(p.size) < all * 1e-9) this.held = this.held.filter((x) => x !== p);
  }
  /** One of the other closing orders fills, no better than the price now and no worse than its last price. */
  fill(x: Close): string[] {
    const p = this.held.find(({ id }) => id === x.id);
    this.closes = this.closes.filter((other) => other !== x);
    if (p === undefined) return [];
    const long = p.size > 0;
    if (long ? x.worst < p.mark : x.worst > p.mark)
      this.close(p, Math.min(Math.abs(p.size), x.size), yes(0.7) ? x.worst : between(x.worst, p.mark));
    return this.forced();
  }
  /** One look of the exchange: the forced close first, because in real cases it won, then the stops in any order. */
  step(calm: boolean): string[] {
    const first = this.forced();
    if (first.length > 0) return first;
    for (const x of mixed(this.stops)) {
      const p = this.held.find(({ id }) => id === x.id);
      if (p === undefined) {
        this.stops = this.stops.filter((other) => other !== x);
        continue;
      }
      const long = p.size > 0;
      const trails = x.type === 'trailing';
      if (trails ? luck() > 0.05 : long ? p.mark > x.at : p.mark < x.at) continue;
      this.stops = this.stops.filter((other) => other !== x);
      // A stop at the market goes ten percent past its price at the most, or as far as somebody let it. One with less room than the leap
      // stays unfilled. Ten percent is a price of five figures, so a hair less is ten percent too.
      const room = Math.abs(x.worst / x.at - 1);
      const past = Math.min(Math.max(MOST, room) * (calm ? luck() : 1), room >= 0.099 ? room : MOST);
      if (this.full.includes(x.id)) continue;
      // With too little room it fills at the last price it takes, or not at all.
      if ((past > room + 1e-9 || (x.type === 'limit' && past > 1e-3)) && yes(0.5)) continue;
      let price = (trails ? p.mark : x.at) * (long ? 1 - Math.min(past, room) : 1 + Math.min(past, room));
      // No order fills beyond its own limit. One of an unknown kind goes off anywhere on the way, and as far past the price as that allows.
      if (trails) {
        if (long ? p.mark < x.worst : p.mark > x.worst) continue;
        price = long ? Math.max(price, x.worst) : Math.min(price, x.worst);
      }
      this.close(p, x.whole ? Math.abs(p.size) : Math.min(Math.abs(p.size), x.size), price);
      const now = this.forced();
      if (now.length > 0) return now;
    }
    return [];
  }
}

export function random(kind: Kind): Exchange {
  const x = new Exchange(kind);
  const tight = yes(0.5);
  // One in five has many stops that nobody can count on.
  const odd = yes(0.2) ? 8 : 1;
  // One in six has few stops and a lot of money: some of these can't be closed by force at all.
  const rich = yes(0.17);
  // An account that shares its money is read for its USDC alone, so most of these trade only in that.
  const all = Object.keys(MARKETS).filter((id) => !x.shares || MARKETS[id]!.dollar === 'USDC' || yes(0.05));
  x.hours = pick([0, 1, 4, 8, 8, 8, 13, 24]);
  for (const id of mixed(all).slice(0, pick([1, 1, 2, 2, 3, 4, 6]))) {
    const mark = Number((10 ** between(-1, 4.5)).toPrecision(6));
    const value = yes(0.15) ? 10 ** between(6, 8.3) : 10 ** between(1.2, 6);
    const way = yes(0.5) ? 1 : -1;
    const leverage = Math.max(1, Math.round(between(1, MARKETS[id]!.tiers[0]![1])));
    const size = value / mark;
    // Twenty lines of a book that holds the position many times over, just about, or not at all.
    const wide = 10 ** between(-4.5, -2.3);
    const each = (size * 10 ** between(-0.1, 2)) / 20;
    const p: Held = {
      id,
      size: way * size,
      mark,
      entry: mark * between(0.7, 1.4),
      leverage,
      shared: yes(0.7),
      own: 0,
      funding: pick([0, 0.0000125, -0.00002, 0.0003, -0.0004, 0.002, -0.002]),
      index: mark * (yes(0.5) ? 1 : between(0.97, 1.03)),
      book: Array.from({ length: 20 }, (_, i) => [mark * (1 - way * wide * (i + 0.5)), each * between(0.5, 1.5)]),
    };
    if (!p.shared) p.own = (rich ? value * between(0.6, 1.6) : (value / leverage) * between(0.6, 1.3)) - x.profit(p);
    x.held.push(p);
    if (yes(0.03)) x.full.push(id);
    if (yes(rich ? 0.3 : 0.97)) x.stops.push(...stopsFor(p, x.stops.length, odd));
    if (yes(0.01)) x.stops.push(...ladder(p, x.stops.length));
    if (yes(0.25)) x.closes.push(closeFor(p));
  }
  for (const pot of new Set(x.held.filter(({ shared }) => shared).map(({ id }) => x.pot(id)))) {
    const margin = add(x.in(pot).map((p) => (Math.abs(p.size) * p.mark) / p.leverage));
    const worth = add(x.in(pot).map((p) => Math.abs(p.size) * p.mark));
    x.cash[pot] =
      (rich ? worth * between(0.3, 1.8) : margin * (0.55 + (tight ? 1 : between(0, 6)))) - add(x.in(pot).map((p) => x.profit(p)));
  }
  if (yes(0.25)) {
    // Up to nearly all that is free. An order may cost more than the account can spare.
    const money = Math.max(20, (x.shares ? Math.abs(x.equity('USDC')) : 1e4) * between(0.02, yes(0.3) ? 0.97 : 0.5));
    x.buys.push({ id: x.shares ? pick(['@107', 'PURR/USDC', '#12']) : 'PURR/USDC', size: money / 0.5, price: 0.5 });
  }
  return x;
}
/** One stop for all of it, or up to three for parts, nearer and farther. Some are too small, some no real stops at all. */
function stopsFor(p: Held, before: number, odd: number): Stop[] {
  const way = Math.sign(p.size);
  const size = Math.abs(p.size);
  const parts = pick([1, 1, 1, 2, 3]);
  const apart = pick([0, 0.05, 0.05, 0.7, 0.7, 0.7, 0.7]);
  let left = 1;
  return Array.from({ length: parts }, (_, i): Stop => {
    const part = i === parts - 1 ? left : left * between(0.2, 0.8);
    left -= part;
    const at = p.mark * (1 - way * Math.min(0.6, (between(0.002, 0.12) * (1 + i * apart) * 2) / Math.sqrt(p.leverage)));
    const much = size * part * (yes(0.03) ? 0.9 : yes(0.1) ? 1.6 : 1);
    return {
      id: p.id,
      at,
      size: much,
      whole: parts === 1 && yes(0.5),
      worst: at * (1 - way * (yes(0.05 * odd) ? between(0.01, 0.1) : yes(0.03) ? between(0.1, 0.35) : 0.1)),
      time: before + i + 10,
      type: yes(0.02 * odd) ? 'limit' : yes(0.02 * odd) ? 'trailing' : 'market',
      target: yes(0.06 * odd) ? { at: p.mark * (1 + way * between(0.01, 0.2)), size: much * pick([1, 0.4]) } : null,
    };
  });
}
/** More stops than are weighed one by one, one of them often much nearer and larger than the others. */
function ladder(p: Held, before: number): Stop[] {
  const way = Math.sign(p.size);
  const size = Math.abs(p.size);
  const parts = pick([61, 70, 130]);
  const first = between(0, 0.6);
  const from = between(0.01, 0.06);
  return Array.from({ length: parts }, (_, i): Stop => {
    const at = p.mark * (1 - way * (i === 0 ? between(0.003, from) : from + i * 0.0002));
    const much = i === 0 ? size * first : (size * (1.02 - first)) / (parts - 1);
    return { id: p.id, at, size: much, whole: false, worst: at * (1 - way * MOST), type: 'market', time: before + i + 40, target: null };
  });
}
/** Mostly an ordinary target. Sometimes one the price has reached, a stop on the wrong side of it, or a limit somebody typed wrong. */
function closeFor(p: Held): Close {
  const way = Math.sign(p.size);
  const kind = pick(['target', 'target', 'target', 'stop', 'limit'] as const);
  const at = p.mark * (1 + way * (kind === 'stop' ? between(0, 0.03) : kind === 'target' ? between(yes(0.2) ? -0.05 : 0, 0.15) : 0));
  const past = kind === 'limit' ? pick([0, 0.05, 0.2]) : yes(0.1) ? between(0.1, 0.3) : MOST;
  return { id: p.id, kind, at, size: Math.abs(p.size) * pick([1, 1, 0.5, 0.2]), worst: at * (1 - way * past), opens: yes(0.1) };
}
/** External: the exchange takes a price of five figures and six decimals. The last price of a stop may be rounded away from the person. */
function offered(price: number, down: boolean): number {
  const step = Math.max(1e-6, 10 ** (Math.floor(Math.log10(price)) - 4));
  const whole = price / Math.min(step, 1);
  return (down ? Math.floor(whole + 1e-9) : Math.ceil(whole - 1e-9)) * Math.min(step, 1);
}
/** The same account with the least money in every pot that still gets the yes. */
export function edge(x: Exchange, go: (x: Exchange) => boolean): Exchange | null {
  const potOf = (p: Held): string => (p.shared ? `all ${x.pot(p.id)}` : p.id);
  const pots = [...new Set(x.held.map(potOf))];
  const much = new Map(pots.map((pot) => [pot, 4]));
  const now = (): Exchange => {
    const y = x.copy();
    for (const pot of pots) {
      const mine = y.held.filter((p) => potOf(p) === pot);
      const money = add(mine.map((p) => much.get(pot)! * Math.abs(p.size) * p.mark - y.profit(p)));
      const [first] = mine;
      if (first!.shared) y.cash[y.pot(first!.id)] = money;
      else first!.own = money;
    }
    return y;
  };
  if (!go(now())) return null;
  for (const pot of pots) {
    let [low, high] = [0, 4];
    for (let i = 0; i < 18; i += 1) {
      const middle = (low + high) / 2;
      much.set(pot, middle);
      if (go(now())) high = middle;
      else low = middle;
    }
    much.set(pot, high);
  }
  return now();
}

/** Documentation, fees: a coin costs 0.07 % at the most, and an app may add up to one percent. */
const DEAREST = 1.0107;

interface Hit {
  way: Way;
  closed: string[];
}
const WAYS = ['jump', 'together', 'one by one', 'wait', 'noise', 'to nothing'] as const;
type Way = (typeof WAYS)[number];
/** Moves every price a little further against the person, to a stop or past it. */
function press(x: Exchange, way: Way, about: { turn: string[]; stride: number }): void {
  for (const p of x.held) {
    if (way === 'one by one' && !about.turn.includes(p.id)) continue;
    const long = p.size > 0;
    const dir = Math.sign(p.size);
    const ahead = x.stops
      .filter((s) => s.id === p.id && s.type !== 'trailing' && (long ? s.at < p.mark : s.at > p.mark))
      .map(({ at }) => at);
    if (ahead.length === 0) {
      // What has no stop may lose all it is worth, and a short may lose any amount.
      // The exchange has no price below six decimals.
      if (way === 'to nothing') p.mark = long ? 1e-6 : p.mark * 3;
      else p.mark *= 1 - dir * between(0, about.stride);
      continue;
    }
    const next = long ? Math.max(...ahead) : Math.min(...ahead);
    const past = next * (1 - dir * MOST * (way === 'jump' || way === 'to nothing' ? 0.99999 : luck()));
    if (way === 'jump' || way === 'to nothing') p.mark = past;
    else if (way === 'wait') p.mark = yes(0.05) ? past : next * (1 + dir * 1e-6);
    else {
      const step = Math.abs(p.mark - next) * between(0, 0.25) + next * 0.0005;
      const to = p.mark - dir * (way === 'noise' && yes(0.35) ? -step : step);
      p.mark = (long ? to <= next : to >= next) ? past : to;
    }
  }
}
/**
 * Prices against the person. Every stop may fill ten percent past its price, and the price may leap as far; everything else is allowed.
 * Gives what was closed by force. With `rings` somebody sleeps until one of these prices is reached, and the price goes a fifth of a percent
 * on while the phone rings: what is closed up to there counts, also by a stop for a part of a position that fills badly.
 */
export function attack(from: Exchange, tries: number, rings: Calls | null = null): Hit | null {
  for (let t = 0; t < tries; t += 1) {
    const x = from.copy();
    const way = rings === null ? WAYS[t % WAYS.length]! : t % 2 === 0 ? 'together' : 'one by one';
    const calm = yes(0.3);
    const order = mixed(x.held.map(({ id }) => id));
    const steps = way === 'jump' || way === 'to nothing' ? order.length * 4 + 6 : rings === null ? 120 : 1500;
    x.stays = yes(0.5);
    // What the waiting orders buy is paid. Funding is taken at three times today's rate, between a hundredth and half a percent an hour,
    // and a rate that turned takes a third of a percent besides. It is paid on the price of its hour, which may be five percent higher.
    if (x.shares && yes(0.8)) for (const { size, price } of x.buys) x.cash['USDC'] = (x.cash['USDC'] ?? 0) - size * price * DEAREST;
    for (const p of x.held) {
      const call = rings?.marks[p.id];
      const far = x.last(p, call === undefined ? undefined : Number(call.price) / 1e18);
      const rate = Math.min(0.005, Math.max(0.0001, 3 * Math.sign(p.size) * p.funding));
      const paid =
        Math.abs(p.size) *
        Math.max(Math.max(p.mark, p.index ?? p.mark) * 1.05, far) *
        (x.hours === 0 ? 0 : rate * x.hours + 0.0035) *
        (yes(0.7) ? 1 : luck());
      if (p.shared) x.cash[x.pot(p.id)] = (x.cash[x.pot(p.id)] ?? 0) - paid;
      else p.own -= paid;
    }
    let closed = x.forced();
    // The price goes to a profit target first. The stop that hangs on it goes with it.
    if (yes(0.5))
      for (const s of x.stops.filter(({ target, type }) => target !== null && type === 'market')) {
        const p = x.held.find(({ id }) => id === s.id);
        if (p === undefined) continue;
        x.close(p, Math.min(Math.abs(p.size), s.target!.size), s.target!.at);
        x.stops = x.stops.filter((other) => other !== s);
      }
    for (let i = 0; i < steps && x.held.length > 0 && closed.length === 0; i += 1) {
      press(x, way, { turn: order.slice(0, Math.floor(i / (steps / order.length)) + 1), stride: rings === null ? 0.02 : 0.001 });
      let rang = false;
      for (const p of x.held) {
        const call = rings?.marks[p.id];
        if (call === undefined || (call.up ? exact(p.mark) < call.price : exact(p.mark) > call.price)) continue;
        rang = true;
        p.mark = (Number(call.price) / 1e18) * (call.up ? 1.002 : 0.998);
      }
      const other = x.closes.find(() => yes(0.1));
      if (other !== undefined) closed = x.fill(other);
      if (closed.length === 0) closed = x.step(calm);
      if (rang) break;
    }
    if (closed.length > 0) return { way, closed };
  }
  return null;
}

export interface Score {
  go: number;
  /** Of those, at the least money that still gets the yes. */
  edge: number;
  /** A yes although some position has no stop for all of it. */
  bare: number;
  /** A yes, and then a forced close. */
  forced: string[];
  /** Refused only because stops come too late or fall together, and for how many of them the attack reached a forced close. */
  refused: number;
  right: number;
  /** "I'll ring you", and then a forced close before any ring. */
  rung: number;
  silent: string[];
  /** Accounts it gives stops to, and those that aren't safe once somebody has set all of them as it says. */
  advised: number;
  wrong: string[];
  /** Accounts it tells that cancelling a waiting order is enough. */
  cancelled: number;
}
const amountIn = (words: string | null, where: RegExp): number | null => {
  const [, found] = (words === null ? null : where.exec(words)) ?? [];
  return found === undefined ? null : Number(found.replaceAll(',', ''));
};
/** The reasons whose advice somebody can carry out to the letter: a stop with its price, or money. */
export const adviceIn = ({ why }: Answer): Answer['why'] =>
  why.filter(({ todo }) => todo !== null && /stop loss .* at [\d,.]+|add about/i.test(todo));
/** The account once somebody has done everything it says, all of it together: what is made smaller, the stops, and the money that is missing. */
export function followed(x: Exchange, answer: Answer): Exchange {
  const y = x.copy();
  const advice = adviceIn(answer);
  const holder = (market: string | null, id: string): Held => y.held.find((q) => q.id === (market ?? id.replace(/^\w+:/, '')))!;
  const sizes = [
    ...advice.map(({ market, id, todo }) => ({ p: holder(market, id), size: amountIn(todo, / smaller, to ([\d,.]*\d) /) })),
    ...answer.doubts
      .filter(({ id }) => id.startsWith('thin:'))
      .map(({ id, todo }) => ({ p: holder(null, id), size: amountIn(todo, /smaller: ([\d,.]*\d) /) })),
  ];
  for (const { p, size } of sizes) {
    const sold = Math.abs(p.size) - (size ?? Infinity);
    // The market pays as little for it as it does at the worst in the book the page allows.
    if (sold > 0) y.close(p, sold, p.mark * (1 - (Math.sign(p.size) * 0.08) / 3));
  }
  const money = new Map<string, number>();
  for (const { id, market, price, todo } of advice) {
    const p = holder(market, id);
    const more = amountIn(todo, /add about ([\d,]+)/i);
    if (more !== null) money.set(p.shared ? `all ${y.pot(p.id)}` : p.id, more);
    const at = price == null ? amountIn(todo, /all of it at ([\d,.]*\d)/) : Number(price);
    if (at === null) continue;
    if (todo!.includes('cancel the old')) y.stops = y.stops.filter((other) => other.id !== market);
    const worst = offered(at * (1 - MOST * Math.sign(p.size)), p.size > 0);
    y.stops.push({ id: p.id, at, size: 0, whole: true, worst, type: 'market', time: 1, target: null });
  }
  for (const p of y.held) if (!p.shared) p.own += money.get(p.id) ?? 0;
  for (const pot of new Set(y.held.filter(({ shared }) => shared).map(({ id }) => y.pot(id))))
    y.cash[pot] = (y.cash[pot] ?? 0) + (money.get(`all ${pot}`) ?? 0);
  return y;
}
export function storm(kind: Kind, accounts: number, from: number): Score {
  seed = from;
  const score: Score = {
    go: 0,
    edge: 0,
    bare: 0,
    forced: [],
    refused: 0,
    right: 0,
    rung: 0,
    silent: [],
    advised: 0,
    wrong: [],
    cancelled: 0,
  };
  for (let done = 0; done < accounts;) {
    const any = random(kind);
    const least = done % 2 === 1 ? edge(any, (y) => y.ask().is === 'go') : null;
    const x = least ?? any;
    if (x.forced().length > 0) continue;
    done += 1;
    const facts = x.facts();
    const { answer, offer } = judge(facts, NONE, { ears: true });
    const { is, why, doubts, rows } = answer;
    const show = (hit: object): string =>
      JSON.stringify({ kind, ...hit, held: x.held, stops: x.stops, closes: x.closes, buys: x.buys, cash: x.cash, hours: x.hours });
    // A ring half a percent away rings in the next minute, and one that is reached already never does.
    for (const [id, { price, up }] of Object.entries(offer?.marks ?? {})) {
      const { mark } = x.held.find((p) => p.id === id)!;
      if ((Number(price) / 1e18 - mark) * (up ? 1 : -1) < mark * 0.005)
        score.silent.push(show({ way: 'ring', closed: [`${id} rings at once`] }));
    }
    if (offer !== null && judge(facts, offer, { ears: true }).answer.is === 'ring') {
      score.rung += 1;
      const hit = attack(x, 6, offer);
      if (hit !== null) score.silent.push(show(hit));
    }
    const advice = adviceIn(answer);
    if (advice.length > 0) {
      const y = followed(x, answer);
      // A waiting order may be filled before anybody looks again.
      if (y.shares && yes(0.5)) {
        for (const { size, price } of y.buys) y.cash['USDC'] = (y.cash['USDC'] ?? 0) - size * price * DEAREST;
        y.buys = [];
      }
      score.advised += 1;
      const then = judge(y.facts(), NONE, { ears: true }).answer;
      const still = then.why.find(
        ({ id, market, what }) =>
          advice.some((a) => a.id === id || (a.market !== null && a.market === market && what !== 'late ring' && what !== 'opens')) ||
          (what === 'together' && !why.some((w) => w.id === id)),
      );
      if (still !== undefined) score.wrong.push(show({ way: advice.map(({ todo }) => todo), closed: [still.words] }));
      const hit = then.is === 'go' ? attack(y, 10) : null;
      if (hit !== null) score.forced.push(show({ ...hit, way: `advised, ${hit.way}` }));
    }
    // Where it says that cancelling an order is enough, for each of these positions or for all of them, it is.
    const cancel = why.filter(({ todo }) => todo !== null && /Or cancel (that|those) order/.test(todo));
    if (cancel.length > 0) {
      const y = x.copy();
      y.buys = [];
      score.cancelled += 1;
      const left = judge(y.facts(), NONE, { ears: true }).answer.why;
      const still = left.find(
        ({ id, what }) => cancel.some((c) => c.id === id) || (what === 'together' && why.every((w) => w.what === 'late stop')),
      );
      if (still !== undefined) score.wrong.push(show({ way: cancel.map(({ todo }) => todo), closed: [still.words] }));
    }
    if (is === 'go') {
      score.go += 1;
      if (least !== null) score.edge += 1;
      if (rows.some(({ covers }) => covers !== '1')) score.bare += 1;
      const hit = attack(x, 25);
      if (hit !== null) score.forced.push(show(hit));
    } else if (is === 'not yet' && doubts.length === 0 && why.every(({ what }) => what === 'late stop' || what === 'together')) {
      score.refused += 1;
      if (attack(x, 40) !== null) score.right += 1;
    }
  }
  return score;
}
