/**
 * What the rooms show while a sentence stands in the line at the top and nothing was sent yet: the same rows, as they would be afterwards.
 * It is worked out from the engine's own preview, and it is gone the moment the sentence is.
 */
import { createContext, useContext, useSyncExternalStore } from 'react';
import { add, cmp, mul, neg, sub, toPixel } from '../../base/dec.ts';
import { countedIn } from '../../base/total.ts';
import type { Dec, Draft, MarketId, Plug, Position, Preview, Side } from '../../plug.ts';
import type { MoneyDraft, SaleAsk, Where } from '../../plug/money.ts';
import { known, type Page } from '../columns/trail.ts';

export interface TradeThen {
  side: Side;
  size: Dec;
  value: Dec;
  /** What closing that part puts in the account. */ brings: Dec | null;
  stop: Dec | null;
  target: Dec | null;
  /** It isn't there yet. */ fresh?: { market: MarketId; leverage: string };
}
export interface Then {
  key: string;
  trades: ReadonlyMap<MarketId, TradeThen>;
  coins: ReadonlyMap<string, { amount: Dec; value: Dec }>;
  /** What comes to the dollars of a place or leaves them, and the same for everything together: a difference, so that a price that moves meanwhile isn't mistaken for it. */
  cash: ReadonlyMap<Where, Dec>;
  total: Dec | null;
  money: MoneyDraft | null;
  /** How much more or less a move of every price would make, against today's line. */
  bend(move: number): number;
}
export class Would {
  private at: Then | null = null;
  private ears = new Set<() => void>();
  read = (): Then | null => this.at;
  watch = (f: () => void): (() => void) => {
    this.ears.add(f);
    return () => this.ears.delete(f);
  };
  say(next: Then | null): void {
    if (next === this.at) return;
    this.at = next;
    for (const f of this.ears) f();
  }
}
export const WouldIs = createContext(new Would());
/** `of` gives a thing out of the maps, or a plain value, so that a row draws only when its own answer changes. */
export function useWould<T>(of: (t: Then) => T): T | null {
  const w = useContext(WouldIs),
    read = (): T | null => {
      const t = w.read();
      return t ? (of(t) ?? null) : null;
    };
  return useSyncExternalStore(w.watch, read, read);
}

const less = (a: Dec, b: Dec): Dec => {
  const x = sub(a, b);
  return x.startsWith('-') ? '0' : x;
};
/** One trade at a move of its price, stopped where it would be stopped. */
const makes = (side: Side, size: number, mark: number, stop: Dec | null, target: Dec | null, move: number): number => {
  const up = side === 'long' ? 1 : -1;
  let p = mark * (1 + move);
  if (stop && (p - Number(stop)) * up < 0) p = Number(stop);
  if (target && (p - Number(target)) * up > 0) p = Number(target);
  return size * (p - mark) * up;
};
function ofDraft(plug: Plug, d: Draft, v = plug.preview(d)): Omit<Then, 'key' | 'money'> | null {
  if (v.problems.some((p) => p.weight === 'stops')) return null;
  const all = known(plug.positions.read()) ?? [],
    trades = new Map<MarketId, TradeThen>(),
    coins = new Map<string, { amount: Dec; value: Dec }>(),
    cash = new Map<Where, Dec>(),
    moved = v.after.equity === null || v.before.equity === null ? null : sub(v.after.equity, v.before.equity),
    total: Dec | null = moved,
    marks = new Map<MarketId, number>();
  const same = (p: Position): TradeThen => ({
    side: p.side,
    size: p.size,
    value: p.value,
    brings: null,
    stop: p.stop?.trigger ?? null,
    target: p.target?.trigger ?? null,
  });
  const put = (p: Position, x: Partial<TradeThen>): void => {
    const t = { ...same(p), ...x };
    marks.set(p.market, toPixel(p.mark));
    trades.set(p.market, { ...t, value: cmp(t.size, p.size) === 0 ? p.value : mul(t.size, p.mark, 'half-up') });
  };
  const market = 'market' in d && d.market ? d.market : null,
    m = market ? known(plug.markets.read())?.find((x) => x.id === market) : null,
    p = all.find((x) => x.market === market);
  const exits = v.exits === undefined ? {} : { stop: v.exits?.stop ?? null, target: v.exits?.target ?? null };
  // What the review closes, and only that: a trade that stays, or that refuses, keeps its row.
  if (d.do === 'close all')
    for (const c of v.closes ?? []) {
      const x = all.find((one) => one.market === c.market);
      if (x) put(x, { size: less(x.size, c.size), brings: c.brings });
    }
  // Until a limit fills it changes no trade and no coin.
  else if ((d.do === 'open' || d.do === 'close') && d.kind === 'limit') return null;
  else if (m?.kind === 'spot' && d.do === 'open' && v.size && v.value) {
    const has = countedIn(known(plug.holdings.read()) ?? []).filter((h) => h.asset === m.base),
      buys = d.side === 'long',
      n = (x: Dec, y: Dec): Dec => (buys ? add(x, y) : less(x, y)),
      net = less(v.value, v.fee ?? '0');
    // A purchase pays its fee in the coin, a sale in the dollars.
    coins.set(m.base, {
      amount: n(
        has.map((h) => h.amount).reduce<Dec>((x, y) => add(x, y), '0'),
        buys ? (v.arrives?.amount ?? v.size) : v.size,
      ),
      value: n(
        has.map((h) => h.value ?? '0').reduce<Dec>((x, y) => add(x, y), '0'),
        buys ? net : v.value,
      ),
    });
    cash.set('trading', buys ? neg(v.value) : net);
  } else if (d.do === 'close' && p && v.size) put(p, { ...exits, size: less(p.size, v.size), brings: v.earns?.amount ?? null });
  else if (d.do === 'protect' && p) put(p, exits);
  else if (d.do === 'flip' && p && v.size)
    put(p, { ...exits, side: p.side === 'long' ? 'short' : 'long', size: less(v.size, p.size), brings: v.earns?.amount ?? null });
  else if (d.do === 'open' && market && v.size && v.value && d.kind === 'market') {
    if (p) {
      const turns = v.effect === 'turns',
        size = v.effect === 'adds' ? add(p.size, v.size) : turns ? sub(v.size, p.size) : less(p.size, v.size);
      put(p, {
        size,
        ...(turns ? { side: d.side } : {}),
        brings: v.effect === 'adds' ? null : (v.earns?.amount ?? null),
        ...exits,
      });
    } else {
      marks.set(market, toPixel(v.price ?? '0'));
      trades.set(market, {
        side: d.side,
        size: v.size,
        value: v.value,
        brings: null,
        stop: v.exits?.stop ?? null,
        target: v.exits?.target ?? null,
        fresh: { market, leverage: String(d.leverage ?? '') },
      });
    }
  }
  if (!trades.size && !coins.size) return null;
  if (trades.size && moved && Number(moved)) cash.set('trading', moved);
  const before = new Map(all.map((x) => [x.market, x])),
    was = new Map(
      [...coins.keys()].map((k) => [
        k,
        countedIn(known(plug.holdings.read()) ?? [])
          .filter((h) => h.asset === k)
          .reduce((n, h) => n + Number(h.value ?? 0), 0),
      ]),
    );
  return {
    trades,
    coins,
    cash,
    total,
    bend: (move) => {
      let x = 0;
      for (const [id, t] of trades) {
        const o = before.get(id),
          mark = marks.get(id)!;
        x +=
          makes(t.side, toPixel(t.size), mark, t.stop, t.target, move) -
          (o ? makes(o.side, toPixel(o.size), mark, o.stop?.trigger ?? null, o.target?.trigger ?? null, move) : 0);
      }
      for (const [k, c] of coins) x += (Number(c.value) - was.get(k)!) * move;
      return x;
    },
  };
}
/** What leaves the person's own wallet beside a copy changes nothing of what Home counts. */
const lieAside = (plug: Plug, where: Where): boolean =>
  known(plug.money?.places.read())?.some((p) => p.where === where && p.aside) === true;
function ofMoney(plug: Plug, d: MoneyDraft): Omit<Then, 'key'> | null {
  const v = plug.money?.preview(d);
  if (!v?.amount || v.problems.some((p) => p.weight === 'stops') || lieAside(plug, d.from)) return null;
  const has = countedIn(known(plug.holdings.read()) ?? []),
    price = d.asset === 'USDC' ? '1' : (has.find((h) => h.asset === d.asset)?.price ?? null);
  const cash = new Map<Where, Dec>(),
    coins = new Map<string, { amount: Dec; value: Dec }>(),
    gone = d.do === 'send' ? v.amount : (v.fee ?? '0');
  if (d.asset === 'USDC') {
    cash.set(d.from, neg(v.amount));
    if (d.do === 'move' && v.arrives) cash.set(d.to, v.arrives);
  } else if (price) {
    const all = has.filter((h) => h.asset === d.asset).reduce<Dec>((n, h) => add(n, h.amount), '0'),
      amount = less(all, gone);
    coins.set(d.asset, { amount, value: mul(amount, price, 'half-up') });
  }
  return {
    trades: new Map(),
    coins,
    cash,
    total: price ? neg(mul(gone, price, 'half-up')) : null,
    money: d,
    bend: (move) => (d.asset === 'USDC' || !price ? 0 : -Number(gone) * toPixel(price) * move),
  };
}
function ofSale(plug: Plug, ask: SaleAsk): Omit<Then, 'key' | 'money'> | null {
  const s = plug.money?.sale?.look(ask);
  if (!s || s.problem || !s.left || !s.price || !s.dollars || lieAside(plug, 'wallet')) return null;
  const all = (known(plug.holdings.read()) ?? []).filter((h) => h.asset === ask.asset).reduce<Dec>((n, h) => add(n, h.amount), '0'),
    amount = less(all, s.amount ?? '0'),
    sold = Number(s.value ?? 0);
  return {
    trades: new Map(),
    coins: new Map([[ask.asset, { amount, value: mul(amount, s.price, 'half-up') }]]),
    cash: new Map([['wallet', sub(s.dollars.after, s.dollars.before)]]),
    total: s.fee ? neg(s.fee) : null,
    bend: (move) => -sold * move,
  };
}
export function wouldOf(plug: Plug, page: Page | null | undefined, preview?: Preview): Then | null {
  const x =
    page?.k === 'sure'
      ? ofDraft(plug, page.draft, preview)
      : page?.k === 'suremoney'
        ? ofMoney(plug, page.draft)
        : page?.k === 'suresell'
          ? ofSale(plug, page.ask)
          : null;
  return x && page ? { money: null, ...x, key: JSON.stringify(page) } : null;
}
