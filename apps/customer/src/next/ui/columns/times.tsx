/**
 * The one line that runs through Home: to the left it goes back in time, to the right it moves every price. Its picture stands in Everything, and
 * the figures beside it follow. Each cell asks for its own figure, so that a moving line draws a few words again and never a page.
 */
import { someRead } from '../../base/known.ts';
import { exactGain } from '../../base/made.ts';
import { metNoun } from '../../base/stop-words.ts';
import { cmp, sub, toPixel, add, div, mul, isZero } from '../../base/dec.ts';
import { useContext, useLayoutEffect, useRef, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import type { Change, Dec, Holding, MarketId, Plug } from '../../plug.ts';
import { Engine, type HeadParts, type Shape } from '../sheet/engine.ts';
import { dollars, gained, pct, tone as toneOf } from '../sheet/figures.ts';
import { Line, momentAt, moveWord, placeOf, rangeOf, spanOf, stamp, type Moment } from '../sheet/moment.ts';
import { markOf, type If, type Row } from '../sheet/rows.ts';
import { HouseIs, useSize } from './kit.tsx';
import { known } from './trail.ts';
import { useOnLayout } from './kept.ts';

/** In the order the play account reads them. */
const STEPS = [
  ['1h', 3_600_000],
  ['1d', 86_400_000],
  ['4h', 14_400_000],
] as const;
const PAD = 13,
  AXIS = 22,
  SAID = 43;
const tone = (n: number | null): string => {
  const t = toneOf(n);
  return t === 'dn' ? 'down' : t;
};
const share = (n: number): string => pct(n, Math.abs(n) >= 1 ? 0 : 2);

/**
 * Every coin in its place once the prices have moved. Only the trading account sells and buys on the way: what is sold there lies among its
 * dollars then, and what is bought lies there also when none of it was held.
 */
export function coinsThere(
  holdings: Iterable<Pick<Holding, 'asset' | 'where' | 'value' | 'onItsWay'>>,
  own: If['own'],
  move: number,
): { asset: string; where: string; value: number | null }[] {
  const left = new Map(own.map((x) => [x.asset, sub(x.change, x.cash)])),
    factor = add('1', move.toFixed(12)),
    held = [...holdings]
      .filter((h) => h.asset !== 'USDC')
      .map((h) => {
        // What is still on its way there can't be sold yet.
        const more = h.where === 'trading' && !h.onItsWay ? left.get(h.asset) : undefined;
        if (more !== undefined) left.delete(h.asset);
        const value = h.value === null ? null : toPixel(more === undefined ? mul(h.value, factor, 'half-up') : add(h.value, more));
        return { asset: h.asset, where: h.where as string, value };
      });
  return [...held, ...[...left].map(([asset, value]) => ({ asset, where: 'trading', value: toPixel(value) }))];
}
const total = (all: readonly { value: number | null }[]): number | null =>
  all.reduce<number | null>((n, x) => (n === null || x.value === null ? null : n + x.value), 0);

/** A chart sample already has pixel precision. Scale it before dividing so a small place cannot round out of a large balance. */
export const sampleShare = (sample: number, piece: Dec, whole: Dec): number | null =>
  isZero(whole) ? (sample === 0 ? 0 : null) : (sample * toPixel(piece)) / toPixel(whole);

/** What a move brings to the dollars of one place: the trades and what is sold to trading, and what the ideas hold to the ideas. */
export function comesTo(where: string, { trades, byIdeas, own }: Pick<If, 'trades' | 'byIdeas' | 'own'>): number {
  if (where === 'ideas') return byIdeas;
  return where === 'trading' ? trades + own.reduce((n, x) => n + toPixel(x.cash), 0) : 0;
}

/**
 * The dollars in trading at a moment of the past: what is left of the total of that moment once everything else is taken out, so that the rows add up to
 * it. The exchange records the trading account at other moments than the total, and for a new account later (#18908). Where its own record says something
 * else by more than those moments explain, the record stands: then a piece is missing, and it isn't hidden in the dollars.
 */
export function leftFor(whole: number | null, beside: number | null, recorded: number | null): number | null {
  if (whole === null || beside === null) return recorded;
  const left = whole - beside;
  if (left < -0.01) return recorded;
  return recorded !== null && Math.abs(left - recorded) > Math.max(1, whole / 100) ? recorded : Math.max(0, left);
}

export class Times {
  readonly line = new Line();
  readonly engine: Engine;
  /** The moment the figures on the screen stand for. */
  at: Moment = { is: 'now' };
  private readonly plug: Plug;
  private readonly all = new Set<() => void>();
  private heads: { parts: HeadParts; shape: Shape }[] = [];
  private readonly rows = new Map<string, Row>();
  private key = '';
  private worth = new Map<string, number | null>();
  private ready = false;
  private offLine: (() => void) | null = null;
  constructor(plug: Plug, startOpen = true) {
    this.plug = plug;
    this.line.span = 'month';
    this.engine = new Engine(plug, this.line, 'Columns', startOpen);
    this.engine.thenSays = 'This is how things stood. What you bought later wasn’t there yet.';
    this.engine.drawn.add(() => {
      this.at = this.line.moment;
      this.worth = new Map();
      this.reason = undefined;
      this.ledger();
      if (this.ready) this.follow();
      for (const f of this.all) f();
    });
    if (startOpen) this.attachLine();
  }
  private attachLine(): void {
    if (this.offLine) return;
    // Wait to subscribe to per-asset historical candles until the user actually scrubs or projects the timeline.
    this.offLine = this.line.watch(() => {
      if (this.line.moment.is !== 'now') this.wake();
    });
  }
  open(): void {
    this.attachLine();
    this.engine.open();
  }
  wake = (): void => {
    if (!this.ready) {
      this.ready = true;
      this.engine.go(true);
    }
  };
  close(): void {
    this.offLine?.();
    this.offLine = null;
    this.engine.close();
  }
  watch = (f: () => void): (() => void) => {
    this.all.add(f);
    return () => {
      this.all.delete(f);
    };
  };
  /** Everything may stand there twice for a moment. The latest one is drawn. */
  show(parts: HeadParts): () => void {
    const h = { parts, shape: this.engine.shape };
    this.heads.push(h);
    this.engine.head(parts);
    return () => {
      this.heads = this.heads.filter((x) => x !== h);
      const last = this.heads.at(-1);
      this.engine.head(last?.parts ?? null);
      if (last) this.engine.resize(last.shape);
    };
  }
  size(parts: HeadParts, shape: Shape): void {
    const h = this.heads.find((x) => x.parts === parts);
    if (h) h.shape = shape;
    if (this.heads.at(-1) === h) this.engine.resize(shape);
  }

  private follow(): void {
    const n = this.engine.now,
      asset = (s: string) => known(this.plug.daily?.asset(s).read()) ?? null,
      rows: Row[] = [];
    for (const m of n.positions.keys()) rows.push({ id: `trade:${m}`, market: m });
    for (const s of n.coins.keys()) rows.push({ id: `coin:${s}`, market: asset(s)?.main ?? null });
    const key = rows.map((r) => r.id + r.market).join();
    if (key === this.key) return;
    this.key = key;
    this.rows.clear();
    for (const r of rows) this.rows.set(r.id, r);
    this.engine.follow(rows);
  }

  // ---- what they had: what came and went since then is taken back, piece by piece, from what they have now
  private lots: readonly { asset: string; many: number; paid: number; at: number }[] = [];
  private came: readonly { t: number; v: number }[] = [];
  private read: unknown = null;
  private ledger(): void {
    const events = known(this.plug.events.read());
    if (!events || events === this.read) return;
    this.read = events;
    const moves = someRead(this.plug.money?.moves.read()),
      lots: { asset: string; many: number; paid: number; at: number }[] = [],
      came: { t: number; v: number }[] = [],
      added: { t: number; v: number }[] = [];
    for (const e of events) {
      const b = e.market === null ? /^([\d.,]+) (\S+) (bought|sold) at/.exec(e.words) : null,
        way = b?.[3] === 'sold' ? -1 : 1;
      if (b)
        lots.push({ asset: b[2]!, many: way * Number(b[1]!.replace(/,/g, '')), paid: way * Math.abs(toPixel(e.amount ?? '0')), at: e.at });
      if (e.what === 'deposit' && e.amount && !/ in transit /.test(e.words)) {
        added.push({ t: e.at, v: toPixel(e.amount) });
        if (
          !moves.some(
            (m) =>
              m.kind === 'deposit' &&
              e.amount !== null &&
              cmp(m.arrives ?? m.amount, e.amount) === 0 &&
              Math.abs((m.endedAt ?? m.startedAt) - e.at) < 3_600_000,
          )
        )
          came.push({ t: e.at, v: toPixel(e.amount) });
      }
    }
    // What was bought or sold at the exchange itself.
    for (const f of someRead(this.plug.fills.read())) {
      const m = this.engine.now.markets.get(f.market);
      if (m?.kind === 'spot') lots.push({ asset: m.base, many: (f.side === 'buy' ? 1 : -1) * toPixel(f.size), paid: 0, at: f.at });
    }
    this.lots = lots;
    this.came = came;
    const news = added.length !== this.engine.added.length;
    this.engine.added = added;
    if (news) this.engine.resize(this.engine.shape);
  }
  /** How much of a coin they had. */
  many(asset: string): number {
    const m = this.at,
      now = toPixel(this.engine.now.coins.get(asset)?.amount ?? '0');
    if (m.is !== 'then') return now;
    const was = this.lots.reduce((n, x) => (x.asset === asset && x.at > m.t ? n - x.many : n), now);
    return was < now * 1e-6 ? 0 : was;
  }

  // ---- what a thing was worth then, or would be worth
  get ahead(): If | null {
    return this.engine.ahead;
  }
  whole(): number | null {
    const m = this.at;
    if (m.is === 'then') return this.engine.worthAtTime(m.t);
    if (m.is === 'if') return this.ahead && !this.engine.now.apart ? this.engine.now.all + this.ahead.change : null;
    return this.engine.now.all;
  }
  /** The price of then against the price of now. */
  private back(id: string): number | null {
    const m = this.at,
      r = this.rows.get(id);
    if (m.is !== 'then' || !r) return null;
    const was = this.engine.priceAt(r, m.t),
      now = markOf(this.engine.now, r);
    const then = this.priceOf(r.market!, m.t) ?? was;
    return then && now ? then / now : null;
  }
  /** The same prices, read the same way, as the account's own line of what it was worth. Read at another step, the parts would miss the total. */
  private priceOf(market: MarketId, t: number): number | null {
    for (const [step, ms] of STEPS) {
      const list = known(this.plug.candles(market, step).read()),
        first = list?.[0],
        last = list?.at(-1);
      if (!list || !first || !last || t < first.t || t >= last.t + ms) continue;
      let lo = 0,
        hi = list.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (list[mid]!.t <= t) lo = mid;
        else hi = mid - 1;
      }
      const c = list[lo]!,
        long = Math.max(1, Math.min(c.t + ms, Date.now()) - c.t);
      return c.o + (c.c - c.o) * Math.min(1, (t - c.t) / long); // the candle of now ends now
    }
    return null;
  }
  // ---- the past is only known at the moments that were recorded, so the line stands on one of them
  private seen(): readonly { t: number; v: number }[] {
    const from = Date.now() - spanOf(this.line.span).ms,
      all = known(this.plug.worth(rangeOf(this.line.span), 'everything').read()) ?? [];
    return all.filter((p, i) => p.t >= from && i < all.length - 1 && p.v > 0);
  }
  put(moment: Moment, held?: boolean): void {
    this.wake();
    if (moment.is === 'then') {
      const all = this.seen(),
        t = moment.t;
      if (all.length) moment = { is: 'then', t: all.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)).t };
    }
    this.line.put(moment, held);
  }
  step(way: -1 | 1, far: boolean): void {
    this.wake();
    const m = this.line.moment,
      all = this.seen();
    if (m.is === 'if' || (m.is === 'now' && way > 0) || !all.length) {
      this.line.step(way, far);
      return;
    }
    // Every key is a step the eye can see, also where many moments were recorded close together.
    const from = m.is === 'then' ? m.t : Date.now(),
      to = from + way * (spanOf(this.line.span).ms / (far ? 15 : 120)),
      next = way < 0 ? (all.findLast((p) => p.t <= to) ?? all[0]!) : all.find((p) => p.t >= to);
    if (next) this.line.put({ is: 'then', t: next.t }, true);
    else this.line.now();
  }
  /** Why everything changed from the start of the span until then. */
  private reason: Change | null | undefined;
  until(): Change | null {
    const m = this.at;
    return m.is !== 'then' ? null : (this.reason ??= this.plug.changeUntil?.(rangeOf(this.line.span), m.t, 'everything') ?? null);
  }
  /** What was made from that moment until now, and what was added since: money that came in is no gain. */
  since(): { made: number; added: number } | null {
    const u = this.until(),
      c = known(this.plug.change(rangeOf(this.line.span), 'everything').read());
    if (!u || !c || c.misses) return null;
    return {
      made: toPixel(sub(exactGain(c), exactGain(u))),
      added: toPixel(sub(add(c.deposits, c.withdrawals), add(u.deposits, u.withdrawals))),
    };
  }
  private once(key: string, make: () => number | null): number | null {
    const was = this.worth.get(key);
    if (was !== undefined) return was;
    const v = make();
    this.worth.set(key, v);
    return v;
  }
  coin(asset: string): number | null {
    return this.once(`coin:${asset}`, () => {
      const m = this.at,
        v = this.engine.now.coins.get(asset)?.value;
      if (m.is === 'if') {
        const there = this.there(m.move).filter((x) => x.asset === asset);
        return there.length ? total(there) : null;
      }
      if (v == null) return null;
      const now = toPixel(this.engine.now.coins.get(asset)!.amount),
        had = this.many(asset);
      if (!had) return 0;
      const b = this.back(`coin:${asset}`);
      return b === null ? null : toPixel(v) * b * (had / (now || 1));
    });
  }
  /** What one of it cost then, or would. */
  each(asset: string): number | null {
    const m = this.at,
      now = this.engine.now.coins.get(asset);
    if (m.is === 'if')
      return now?.value == null || isZero(now.amount)
        ? null
        : toPixel(mul(div(now.value, now.amount, 'half-up'), add('1', m.move.toFixed(12)), 'half-up'));
    const [v, n] = [this.coin(asset), this.many(asset)];
    return v !== null && n ? v / n : null;
  }
  /** A stop, or a sale that waits, sells all of it before the prices are there. */
  sold(asset: string): boolean {
    const [left, now] = [this.coin(asset), this.engine.now.coins.get(asset)?.value];
    return (
      this.at.is === 'if' &&
      !!this.ahead?.own.some((x) => x.asset === asset && x.ends) &&
      left !== null &&
      now != null &&
      left < toPixel(now) / 100
    );
  }
  /** How far its price has come since then, or would go. */
  went(asset: string): number | null {
    const m = this.at;
    if (m.is === 'if') return !m.only || m.only.symbol === asset ? m.move : 0;
    const b = this.back(`coin:${asset}`);
    return b ? 1 / b - 1 : null;
  }
  cash(where: string): number | null {
    return this.once(`cash:${where}`, () => {
      const m = this.at,
        value = this.engine.now.holdings.get(`USDC|${where}`)?.value;
      if (value === null || this.engine.now.places.get(where)?.read === 'unknown') return null;
      const v = toPixel(value ?? '0');
      if (m.is === 'then') {
        const recorded = this.engine.dollarsAt(where, v, m.t),
          // What another wallet held is in the whole and in no place here, so there only the record can say it.
          was = where === 'trading' && !this.engine.now.apart ? leftFor(this.whole(), this.beside(), recorded) : recorded;
        if (was === null || where !== 'wallet') return was;
        return Math.max(
          0,
          was + this.lots.reduce((n, x) => (x.at > m.t ? n + x.paid : n), 0) - this.came.reduce((n, x) => (x.t > m.t ? n + x.v : n), 0),
        );
      }
      return v + (this.ahead ? comesTo(where, this.ahead) : 0);
    });
  }
  /** Everything they had then beside the dollars in trading. Null: a piece isn't known, or a coin was there that they have no more and no row names. */
  private beside(): number | null {
    const { at } = this,
      { coins, holdings } = this.engine.now;
    if (at.is !== 'then') return null;
    const gone = new Map<string, number>();
    for (const x of this.lots) if (!coins.has(x.asset) && x.at > at.t) gone.set(x.asset, (gone.get(x.asset) ?? 0) - x.many);
    if ([...gone.values()].some((many) => many > 1e-9)) return null;
    let sum = 0;
    for (const v of [
      ...[...coins.keys()].map((asset) => this.coin(asset)),
      ...[...holdings.values()].filter((h) => h.asset === 'USDC' && h.where !== 'trading').map((h) => this.cash(h.where)),
    ]) {
      if (v === null) return null;
      sum += v;
    }
    return sum;
  }
  private there(move: number): ReturnType<typeof coinsThere> {
    return coinsThere(this.engine.now.each, this.ahead?.own ?? [], move);
  }
  place(where: string): number | null {
    return this.once(`place:${where}`, () => {
      const m = this.at;
      let sum = this.cash(where);
      if (m.is === 'if') {
        const coins = total(this.there(m.move).filter((x) => x.where === where));
        return sum === null || coins === null ? null : sum + coins;
      }
      for (const h of this.engine.now.holdings.values()) {
        if (h.where !== where || h.asset === 'USDC' || sum === null) continue;
        const own = this.engine.now.coins.get(h.asset),
          v = this.coin(h.asset);
        if (v === null || own?.value == null || h.value === null) return null;
        const part = sampleShare(v, h.value, own.value);
        if (part === null) return null;
        sum += part;
      }
      return sum;
    });
  }
  /** All of one thing, wherever it lies. Dollars are one thing too. */
  of(asset: string): number | null {
    return asset === 'USDC'
      ? this.once('dollars', () => {
          let sum: number | null = 0;
          for (const h of this.engine.now.holdings.values())
            if (h.asset === 'USDC') {
              const v = this.cash(h.where);
              sum = v === null || sum === null ? null : sum + v;
            }
          return sum;
        })
      : this.coin(asset);
  }
  /** What everything is made of, at this moment: the sum and the largest. */
  made(): { sum: number; most: number } | null {
    let sum = 0,
      most = 0;
    // A buy that waits may bring a coin that isn't held yet.
    const bought = this.at.is === 'if' ? (this.ahead?.own ?? []).map((x) => x.asset) : [];
    for (const s of new Set(['USDC', ...this.engine.now.coins.keys(), ...bought])) {
      const v = this.of(s);
      if (v === null) return null;
      sum += v;
      most = Math.max(most, v);
    }
    return { sum: sum || 1, most: most || 1 };
  }
  /** What an open trade had made by then, or would have made, as money and as a share of what was put in. */
  trade(market: MarketId): { made: number | null; share: number | null; end: string | null } {
    const p = this.engine.now.positions.get(market),
      m = this.at,
      none = { made: null, share: null, end: null };
    if (!p) return none;
    const own = (Number(p.entry) * toPixel(p.size)) / Number(p.leverage),
      say = (v: number, end: string | null = null) => ({ made: v, share: own ? v / own : null, end });
    if (m.is === 'if') {
      const e = this.ahead?.ends.find((x) => x.market === market);
      return e ? say(Number(e.profit), e.ends ?? null) : none;
    }
    if (m.is !== 'then') return none;
    if (p.openedAt !== null && m.t < p.openedAt) return { ...none, end: 'not open' };
    const b = this.back(`trade:${market}`),
      q = toPixel(this.engine.now.quotes[market]?.mark ?? p.mark);
    return b === null ? none : say((q * b - Number(p.entry)) * toPixel(p.size) * (p.side === 'long' ? 1 : -1));
  }
  /** Which moment it is, in words. What draws with the line itself names the line's own moment: `at` follows only with the next frame. */
  word(m: Moment = this.at): string {
    return m.is === 'then' ? stamp(m.t, this.line.span) : m.is === 'if' ? moveWord(m.move, m.only?.symbol) : '';
  }
}

const useTimes = (): Times => useContext(HouseIs).times!,
  never = (): (() => void) => () => {};
/** A few words that belong to the moment of the line, as one text. Null as long as it stands at now. */
export function useAt(of: (t: Times) => string | null): string | null {
  const t = useContext(HouseIs).times,
    read = (): string | null => (!t || t.line.moment.is === 'now' || t.at.is === 'now' || (t.at.is === 'if' && t.at.typed) ? null : of(t));
  return useSyncExternalStore(t?.watch ?? never, read, read);
}
/** One figure. At another moment than now it says what was, or what would be. */
export function At({ of, children }: { of: (t: Times) => Cell; children?: ReactNode }): JSX.Element {
  const s = useAt((t) => {
    const [text, c = ''] = of(t);
    return `${c}|${text}`;
  });
  if (s === null) return <>{children}</>;
  const cut = s.indexOf('|');
  return <span className={s.slice(0, cut)}>{s.slice(cut + 1)}</span>;
}
export type Cell = readonly [text: string, tone?: string];
const NONE: Cell = ['–', 'old'];
export const money = (v: number | null, plus = false): Cell => (v === null ? NONE : [dollars(v, 0, plus), plus ? tone(v) : '']);
/** How far the price has come since then, or would go. */
export const went = (t: Times, asset: string): Cell => {
  const v = t.at.is === 'then' && !t.many(asset) ? null : t.went(asset);
  return v === null ? [''] : [share(v), tone(v)];
};
/** A coin that was bought later stands there without a figure. */
export const coinWas = (t: Times, asset: string): Cell => {
  const v = t.coin(asset);
  return t.sold(asset) ? ['sold', 'old'] : v === 0 && t.at.is === 'then' ? ['not yet', 'old'] : money(v);
};
export const tradeMade = (t: Times, m: MarketId): Cell => {
  const x = t.trade(m);
  return x.end === 'not open' ? [x.end, 'old'] : money(x.made, true);
};
const ENDS: Record<string, Cell> = {
  stop: [metNoun('stop'), 'down'],
  target: [metNoun('target'), 'up'],
  liquidation: [metNoun('liquidation'), 'down'],
};
export const tradeShare = (t: Pick<Times, 'trade'>, m: MarketId): Cell => {
  const x = t.trade(m);
  return (x.end && ENDS[x.end]) || (x.share === null ? [''] : [pct(x.share, 1), tone(x.share)]);
};
/** A word above figures that means something else at another moment. */
export const Word = ({ now, then, would }: { now: string; then: string; would: string }): JSX.Element => (
  <At of={(t) => [t.at.is === 'then' ? then : would, 'moment']}>{now}</At>
);

export function Back(): JSX.Element | null {
  const t = useTimes(),
    held = useSyncExternalStore(t.line.watch, () => t.line.held);
  return held ? (
    <button
      type="button"
      tabIndex={-1}
      className="back"
      onClick={(e) => {
        e.stopPropagation();
        t.line.now();
      }}
    >
      Back to now<kbd>Esc</kbd>
    </button>
  ) : null;
}
/** The three things a head says about the moment: which one, how much it was, and how far that is from now. */
export function useHead(): { word: string; figure: string; tone: string; more: string; past: boolean } | null {
  const s = useAt((t) => {
    const v = t.whole(),
      all = t.engine.now.all,
      then = t.at.is === 'then',
      /** What the open wallet would make, where the whole isn't known. */
      lone = t.at.is === 'if' && t.engine.now.apart ? (t.ahead?.change ?? null) : null,
      c = v === null ? lone : then ? (t.since()?.made ?? all - v) : v - all;
    return [
      t.word(),
      v !== null ? dollars(v, 0) : lone === null ? 'Not known' : dollars(lone, 0, true),
      tone(c),
      c === null || v === null ? '' : then ? `${gained(c)} since then` : `${dollars(c, 0, true)}  ${all ? pct(c / all, 1) : ''}`,
      then ? '1' : '',
    ].join('|');
  });
  if (s === null) return null;
  const [word = '', figure = '', c = '', more = '', then = ''] = s.split('|');
  return { word, figure, tone: c, more, past: !!then };
}

/** The picture itself. Over it the line follows the hand; pressing holds it there, dragging moves it, and with the keys on it ← and → do. */
export function Stretch({ high }: { high: number }): JSX.Element {
  const t = useTimes(),
    [box, size] = useSize<HTMLDivElement>(),
    lanes = Math.max(0, size.w - 2 * PAD),
    ahead = Math.min(420, Math.max(210, Math.round(lanes * 0.42))),
    then = Math.max(1, lanes - ahead),
    head = high - AXIS - SAID;
  const canvas = useRef<HTMLCanvasElement>(null),
    axis = useRef<HTMLCanvasElement>(null),
    tag = useRef<HTMLSpanElement>(null),
    rule = useRef<HTMLDivElement>(null),
    veil = useRef<HTMLDivElement>(null),
    words = useRef<HTMLSpanElement>(null),
    parts = useRef<HeadParts | null>(null),
    down = useRef<{ x: number; moved: boolean } | null>(null);
  useLayoutEffect(() => {
    const p = {
      words: words.current!,
      canvas: canvas.current!,
      axis: axis.current!,
      tag: tag.current!,
      rule: rule.current!,
      veil: veil.current!,
    };
    parts.current = p;
    return t.show(p);
  }, [t]);
  useOnLayout([t, lanes, then, ahead, head, devicePixelRatio], () => {
    if (parts.current && lanes) t.size(parts.current, { ...t.engine.shape, past: then, ahead, head });
  });
  const is = useSyncExternalStore(t.watch, () => t.at.is),
    span = useSyncExternalStore(t.line.watch, () => t.line.span),
    spot = (e: React.PointerEvent): number => e.clientX - box.current!.getBoundingClientRect().left - PAD,
    line = t.line;
  const put = (x: number, held?: boolean): void => {
    t.put(momentAt(Math.max(0, Math.min(lanes, x)), then, ahead, line.span), held);
  };
  return (
    <div
      ref={box}
      className="stretch"
      data-is={is}
      data-row="line"
      tabIndex={-1}
      role="slider"
      aria-label="The time, or a move of every price"
      aria-valuetext={t.word() || 'Now'}
      aria-valuenow={0}
      style={{ height: high }}
      onPointerMove={(e) => {
        const x = spot(e),
          d = down.current;
        if (d) {
          if (!d.moved && Math.abs(e.clientX - d.x) > 4) {
            d.moved = true;
            box.current!.setPointerCapture(e.pointerId);
          }
          if (d.moved) put(x, true);
        } else if (!line.held) put(x);
      }}
      onPointerLeave={() => {
        if (!line.held && !down.current) line.now();
      }}
      onPointerDown={(e) => {
        if (!e.button) down.current = { x: e.clientX, moved: false };
      }}
      onPointerUp={(e) => {
        const d = down.current;
        down.current = null;
        if (!d) return;
        if (d.moved ? line.moment.is === 'now' : false) line.now();
        else if (!d.moved) {
          const m = momentAt(spot(e), then, ahead, line.span);
          if (m.is === 'now') line.now();
          else t.put(m, true);
        }
      }}
      onPointerCancel={() => {
        down.current = null;
      }}
    >
      <canvas ref={canvas} />
      <canvas ref={axis} />
      <div className="over" style={{ height: head + AXIS }}>
        <div ref={veil} className="veil" hidden />
        <div className="mid" style={{ left: Math.round(placeOf(0, then, ahead) * devicePixelRatio) / devicePixelRatio }} />
        <div ref={rule} className="rule">
          <span ref={tag} className="tag" />
        </div>
      </div>
      <p>
        <span>
          Move the line: left goes back {{ day: 'a day', week: 'a week', month: 'a month', quarter: 'three months', year: 'a year' }[span]},
          right moves every price. The figures here and in the first column go with it.
        </span>
        <span ref={words} />
      </p>
    </div>
  );
}
