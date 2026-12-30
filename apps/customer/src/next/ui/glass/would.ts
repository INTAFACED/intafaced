/**
 * What the rooms show while a sentence stands in the line at the top and nothing was sent yet: the same rows, as they would be afterwards.
 * It is worked out from the engine's own preview, and it is gone the moment the sentence is.
 */
import { createContext, useContext, useSyncExternalStore } from 'react';
import { add, cmp, mul, neg, sub, toPixel } from '../../base/dec.ts';
import { countedIn } from '../../base/total.ts';
import type { Dec, Draft, MarketId, Plug, Position, Preview, Side } from '../../plug.ts';
import type { MoneyDraft, SaleAsk, Where } from '../../plug/money.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { known, type Page } from '../columns/trail.ts';

export interface TradeThen {
  side: Side;
  size: Dec;
  value: Dec;
  /** What closing that part puts in the account. */ brings: Dec | null;
  stop: Dec | null;
  target: Dec | null;
  /** It isn't there yet. Without a leverage, its sentence named none. */ fresh?: { market: MarketId; leverage: Dec | null };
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

/** The leverage a trade that isn't there yet would open with: its own, or the one its market is set to, as the review counts. Null: not read. */
export function useFreshLeverage(fresh: NonNullable<TradeThen['fresh']>): Dec | null {
  const plug = usePlug(),
    set = useKnown(fresh.leverage === null ? plug.setting?.(fresh.market) : undefined);
  return fresh.leverage ?? set?.leverage ?? null;
}

const less = (a: Dec, b: Dec): Dec => {
  const x = sub(a, b);
  return x.startsWith('-') ? '0' : x;
};
/** One trade at a move of its price, stopped where it would be stopped. */
const makes = (side: Side, size: Dec, mark: Dec, stop: Dec | null, target: Dec | null, move: Dec): Dec => {
  const up = side === 'long' ? 1 : -1;
  let p = mul(mark, add('1', move), 'half-up');
  if (stop && cmp(p, stop) * up < 0) p = stop;
  if (target && cmp(p, target) * up > 0) p = target;
  return mul(size, up === 1 ? sub(p, mark) : sub(mark, p), 'half-up');
};
function ofDraft(plug: Plug, d: Draft, v = plug.preview(d)): Omit<Then, 'key' | 'money'> | null {
  if (v.problems.some((p) => p.weight === 'stops')) return null;
  const market = 'market' in d && d.market ? d.market : null,
    m = market ? known(plug.markets.read())?.find((x) => x.id === market) : null,
    positions = m?.kind === 'spot' ? null : plug.positions.read();
  if (positions && positions.is !== 'known') return null;
  const all = positions?.value ?? [],
    trades = new Map<MarketId, TradeThen>(),
    coins = new Map<string, { amount: Dec; value: Dec }>(),
    cash = new Map<Where, Dec>(),
    moved = v.after.equity === null || v.before.equity === null ? null : sub(v.after.equity, v.before.equity),
    total: Dec | null = moved,
    marks = new Map<MarketId, Dec>();
  let changed: Dec = '0';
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
    marks.set(p.market, p.mark);
    trades.set(p.market, { ...t, value: cmp(t.size, p.size) === 0 ? p.value : mul(t.size, p.mark, 'half-up') });
  };
  if (d.do === 'open' && !m) return null;
  const p = all.find((x) => x.market === market);
  const exits = v.exits === undefined ? {} : { stop: v.exits?.stop ?? null, target: v.exits?.target ?? null };
  // What the review closes, and only that: a trade that stays, or that refuses, keeps its row.
  if (d.do === 'close all')
    for (const c of v.closes ?? []) {
      const x = all.find((one) => one.market === c.market);
      if (x) put(x, { size: less(x.size, c.size), brings: c.brings });
    }
  // Until a limit fills it changes no trade and no coin.
  else if ((d.do === 'open' || d.do === 'close') && d.kind === 'limit') return null;
  else if (m?.kind === 'spot' && (d.do === 'open' || d.do === 'close') && v.size && v.value) {
    const holdings = plug.holdings.read();
    if (holdings.is !== 'known' || v.fee === null) return null;
    const has = countedIn(holdings.value).filter((h) => h.asset === m.base);
    let was = '0';
    for (const h of has) {
      if (h.value === null) return null;
      was = add(was, h.value);
    }
    const buys = d.do === 'open' && d.side === 'long';
    if (v.arrives && v.arrives.asset !== (buys ? m.base : m.quote)) return null;
    // The fee in dollars cannot tell us the exact number of coins that landed.
    const received = v.arrives?.amount ?? (buys ? (cmp(v.fee, '0') === 0 ? v.size : null) : less(v.value, v.fee));
    if (received === null) return null;
    const held = add('0', ...has.map((h) => h.amount)),
      amount = buys ? add(held, received) : less(held, v.size),
      price = has.find((h) => h.where === 'trading' && !h.onItsWay)?.price ?? v.price;
    if (price == null) return null;
    const value =
      cmp(amount, '0') === 0 ? '0' : buys ? add(was, mul(received, price, 'half-up')) : less(was, mul(v.size, price, 'half-up'));
    changed = sub(value, was);
    coins.set(m.base, { amount, value });
    cash.set(
      'trading',
      buys ? (v.before.free != null && v.after.free != null ? sub(v.after.free, v.before.free) : neg(v.value)) : received,
    );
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
      if (v.price === null) return null;
      marks.set(market, v.price);
      trades.set(market, {
        side: d.side,
        size: v.size,
        value: v.value,
        brings: null,
        stop: v.exits?.stop ?? null,
        target: v.exits?.target ?? null,
        fresh: { market, leverage: d.leverage ?? null },
      });
    }
  }
  if (!trades.size && !coins.size) return null;
  if (trades.size && moved && cmp(moved, '0') !== 0) cash.set('trading', moved);
  const before = new Map(all.map((x) => [x.market, x]));
  return {
    trades,
    coins,
    cash,
    total,
    bend: (move) => {
      const by = move.toFixed(12);
      let x = mul(changed, by, 'half-up');
      for (const [id, t] of trades) {
        const o = before.get(id),
          mark = marks.get(id)!;
        x = add(x, makes(t.side, t.size, mark, t.stop, t.target, by));
        if (o) x = sub(x, makes(o.side, o.size, mark, o.stop?.trigger ?? null, o.target?.trigger ?? null, by));
      }
      return toPixel(x);
    },
  };
}
/** What leaves the person's own wallet beside a copy changes nothing of what Home counts. */
const lieAside = (plug: Plug, where: Where): boolean =>
  known(plug.money?.places.read())?.some((p) => p.where === where && p.aside) === true;
function ofMoney(plug: Plug, d: MoneyDraft): Omit<Then, 'key'> | null {
  const v = plug.money?.preview(d);
  if (!v?.amount || v.problems.some((p) => p.weight === 'stops') || lieAside(plug, d.from)) return null;
  const holdings = plug.holdings.read();
  const has = holdings.is === 'known' ? countedIn(holdings.value).filter((h) => h.asset === d.asset) : [],
    price = d.asset === 'USDC' ? '1' : has.find((h) => h.where === d.from && !h.onItsWay)?.price,
    cash = new Map<Where, Dec>(),
    coins = new Map<string, { amount: Dec; value: Dec }>(),
    gone = d.do === 'send' ? v.amount : v.fee;
  const total = price && gone !== null ? neg(mul(gone, price, 'half-up')) : null;
  if (d.asset === 'USDC') {
    cash.set(d.from, neg(v.amount));
    if (d.do === 'move' && v.arrives) cash.set(d.to, v.arrives);
  } else if (price && gone !== null) {
    const amount = less(add('0', ...has.map((h) => h.amount)), gone);
    coins.set(d.asset, { amount, value: mul(amount, price, 'half-up') });
  }
  return {
    trades: new Map(),
    coins,
    cash,
    total,
    money: d,
    bend: (move) => (d.asset === 'USDC' || total === null ? 0 : toPixel(mul(total, move.toFixed(12), 'half-up'))),
  };
}
function ofSale(plug: Plug, ask: SaleAsk): Omit<Then, 'key' | 'money'> | null {
  const s = plug.money?.sale?.look(ask);
  if (!s || s.problem || !s.left || !s.price || !s.dollars || lieAside(plug, 'wallet')) return null;
  const holdings = plug.holdings.read();
  if (holdings.is !== 'known' || s.amount === null || s.value === null) return null;
  const all = countedIn(holdings.value).filter((h) => h.asset === ask.asset),
    amount = less(add('0', ...all.map((h) => h.amount)), s.amount),
    sold = neg(s.value);
  return {
    trades: new Map(),
    coins: new Map([[ask.asset, { amount, value: mul(amount, s.price, 'half-up') }]]),
    cash: new Map([['wallet', sub(s.dollars.after, s.dollars.before)]]),
    total: s.fee ? neg(s.fee) : null,
    bend: (move) => toPixel(mul(sold, move.toFixed(12), 'half-up')),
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
export const plantTrial = 'Practice network';
