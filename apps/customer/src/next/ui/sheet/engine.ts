/** Keeps the sheet true: it writes the figures of every line and draws its picture whenever a price or the moment moves. React only says which lines there are. */
import { coverOf, shareCovered } from '../../base/cover.ts';
import { isWithout } from '../../base/fired.ts';
import { toPixel, add, cmp, mul, sub } from '../../base/dec.ts';
import { money, percent } from '../../base/format.ts';
import { exactGain, shareOf } from '../../base/made.ts';
import { away, onAway } from '../../base/windows.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Candle, Dec, Plug } from '../../plug.ts';
import { inCents } from '../../base/total.ts';
import { ahead, C, hair, kept, level, past, pen, upright, type Then } from './draw.ts';
import { brief, dollars, fromNumber, held, pct, placesOf, plain, tone } from './figures.ts';
import { Histories, type Want } from './histories.ts';
import { dayWord, moveWord, placeOf, rangeOf, REACH, spanOf, stamp, timeWord, type Line } from './moment.ts';
import {
  countedOf,
  figuresOf,
  ifAll,
  marksOf,
  markOf,
  readNow,
  sumKnown,
  type If,
  type Kind,
  type Now,
  type Room,
  type Row,
} from './rows.ts';

type Cell = readonly [text: string, tone?: string];
interface Drawn {
  row: Row;
  el: HTMLElement;
  cells: readonly HTMLElement[];
  note: HTMLElement;
  subs: readonly HTMLElement[];
  canvas: HTMLCanvasElement;
  was: string[];
  dirty: boolean;
  seen: boolean;
  last: number;
}
export interface Shape {
  past: number;
  ahead: number;
  rows: Record<Kind, number>;
  head: number;
}
interface Said {
  cells: readonly Cell[];
  note: Cell;
  /** The second line of an open trade: under its name, under what it made, under what is nearest. */ under?: readonly [Cell, Cell, Cell];
}
export interface HeadParts {
  total: HTMLElement;
  when: HTMLElement;
  change: HTMLElement;
  words: HTMLElement;
  split: HTMLElement;
  canvas: HTMLCanvasElement;
  axis: HTMLCanvasElement;
  tag: HTMLElement;
  rule: HTMLElement;
  veil: HTMLElement;
}
const EMPTY: Cell = [''];
const since = (t: number): string => (Date.now() - t < 86_400_000 ? timeWord(t) : dayWord(t));

export class Engine {
  readonly plug: Plug;
  readonly line: Line;
  now: Now;
  readonly past: Histories;
  private readonly rows = new Map<string, Drawn>();
  private readonly heads = new Map<HTMLElement, { kind: Row['kind']; words: readonly string[] }>();
  private parts: HeadParts | null = null;
  shape: Shape = { past: 600, ahead: 360, rows: { trade: 42, coin: 26, dollars: 26, watch: 26, done: 26 }, head: 120 };
  /** One scale for everything that is not a trade, so a quiet week looks quiet beside a wild one. */
  private scale = 0.04;
  /** What every price moving would do, while the line stands there. */
  ahead: If | null = null;
  /** Called after every drawing, for figures that stand outside the sheet. */
  readonly drawn = new Set<() => void>();
  /** Lines without a place on the sheet whose past is needed as well. */
  private also: readonly Row[] = [];
  private readonly letters: string;
  /** Money that came from outside or left, written into the picture of everything, so that a step in it explains itself. */
  added: readonly { t: number; v: number }[] = [];
  /** What the figures beside the line stand for in the past. */
  thenSays = 'Each line shows what you have today, at the price of then.';
  private frame = 0;
  private slow = 0;
  private laterTimer = 0;
  private closed = false;
  private readonly offs: (() => void)[] = [];
  private readonly headOffs: (() => void)[] = [];
  private headDirty = true;
  private span = '';
  private worthAt = 0;
  private readonly eye: IntersectionObserver;

  readonly room: Room;
  constructor(plug: Plug, line: Line, room: Room = 'home', letters = 'Inter', startOpen = true) {
    this.plug = plug;
    this.line = line;
    this.room = room;
    this.letters = letters;
    this.closed = !startOpen;
    this.now = readNow(plug);
    this.past = new Histories(plug, (market) => {
      for (const d of this.rows.values()) if (d.row.market === market) d.dirty = true;
      this.go();
    });
    const lang = this.letters;
    this.eye = new IntersectionObserver(
      (all) => {
        for (const e of all) {
          const d = this.rows.get((e.target as HTMLElement).dataset.row ?? '');
          if (d && d.el === e.target) {
            d.seen = e.isIntersecting;
            d.dirty = true;
          }
        }
        this.want();
        this.go();
      },
      { rootMargin: '200px 0px' },
    );
    if (startOpen) this.open();
    // A picture drawn before its letters are there would keep the wrong ones.
    void Promise.all([`500 11px ${lang}`, `460 12px ${lang}`].map((f) => document.fonts.load(f))).then(() => {
      if (this.closed) return;
      this.all();
      this.go();
    });
  }
  /** Attaches (or re-attaches after close() on <Activity mode="hidden">) all feed watchers, observers, and periodic redraws. */
  open(): void {
    if (!this.closed && this.offs.length > 0) return;
    this.closed = false;
    const { plug, line } = this;
    this.offs.push(
      onAway(() => {
        if (!away()) this.go(true);
      }),
    );
    const idle = (): boolean => !this.parts && !this.rows.size && !this.also.length && !this.drawn.size;
    const later = (): void => {
      if (this.closed) return;
      if (away() || idle()) {
        this.stale = true;
        return;
      }
      if (this.laterTimer) return;
      this.laterTimer = window.setTimeout(() => {
        this.laterTimer = 0;
        if (this.closed) return;
        if (away() || idle()) {
          this.stale = true;
          return;
        }
        this.go(true);
      }, 160);
    };
    for (const l of [
      plug.quotes,
      plug.positions,
      (plug.seen ?? plug).holdings,
      plug.orders,
      (plug.seen ?? plug).account,
      ...(plug.trades ? [plug.trades] : []),
      ...(plug.money ? [plug.money.places, plug.money.moves, plug.money.gaps] : []),
    ])
      this.offs.push(l.watch(later));
    this.offs.push(
      line.watch(() => {
        if (this.span !== line.span) {
          this.span = line.span;
          this.all();
          this.want();
        }
        this.go();
      }),
    );
    for (const d of this.rows.values()) this.eye.observe(d.el);
    if (this.parts && this.headOffs.length === 0) this.attachHead();
    this.slow = window.setInterval(() => {
      if (away() || idle()) {
        this.stale = true;
        return;
      }
      this.all();
      this.go(true);
    }, 15_000);
    this.all();
    this.want();
    this.go(true);
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    clearTimeout(this.laterTimer);
    this.laterTimer = 0;
    clearInterval(this.slow);
    this.slow = 0;
    for (const f of this.offs.splice(0)) f();
    this.detachHead();
    this.eye.disconnect();
    this.past.close();
  }
  private all(): void {
    for (const d of this.rows.values()) d.dirty = true;
    this.headDirty = true;
  }
  resize(shape: Shape): void {
    this.shape = shape;
    this.all();
    this.go();
  }

  row = (row: Row, el: HTMLElement | null): void => {
    const was = this.rows.get(row.id);
    if (!el) {
      return;
    }
    if (was?.el === el) {
      was.row = row;
      return;
    }
    if (was) this.eye.unobserve(was.el);
    this.rows.set(row.id, {
      row,
      el,
      cells: [...el.querySelectorAll<HTMLElement>('[data-c]')],
      note: el.querySelector<HTMLElement>('[data-n]')!,
      subs: [...el.querySelectorAll<HTMLElement>('[data-s]')],
      canvas: el.querySelector('canvas')!,
      was: [],
      dirty: true,
      seen: false,
      last: 0,
    });
    this.eye.observe(el);
    this.go();
  };
  /** Called when the list of lines changed: forgets the ones that left. */
  keep(ids: ReadonlySet<string>): void {
    for (const [id, d] of this.rows)
      if (!ids.has(id)) {
        this.eye.unobserve(d.el);
        this.rows.delete(id);
      }
    this.want();
    this.go(true);
  }
  private attachHead(): void {
    const redraw = () => {
      this.headDirty = true;
      this.go();
    };
    for (const range of ['3M', '1D'] as const) this.headOffs.push(this.plug.worth(range, 'everything').watch(redraw));
  }
  private detachHead(): void {
    for (const off of this.headOffs.splice(0)) off();
  }
  head(parts: HeadParts | null): void {
    if (!parts) this.detachHead();
    else if (!this.parts || this.headOffs.length === 0) this.attachHead();
    this.parts = parts;
    this.headDirty = true;
    this.go();
  }
  titles(el: HTMLElement | null, kind: Row['kind'], words: readonly string[]): void {
    if (el) {
      this.heads.set(el, { kind, words });
      this.go();
    }
  }

  follow(rows: readonly Row[]): void {
    this.also = rows;
    this.want();
    this.go(true);
  }
  private want(): void {
    this.past.want(this.wants());
  }
  private wants(): Want[] {
    const s = spanOf(this.line.span),
      out: Want[] = [];
    for (const d of this.rows.values())
      if (d.seen && d.row.market) out.push({ market: d.row.market, step: s.step, stays: d.row.kind === 'trade', from: Date.now() - s.ms });
    for (const r of this.also) if (r.market) out.push({ market: r.market, step: s.step, stays: false, from: Date.now() - s.ms });
    const seen = new Set<string>();
    return out.sort((a, b) => Number(b.stays) - Number(a.stays)).filter((w) => !seen.has(w.market) && !!seen.add(w.market));
  }
  go(fresh = false): void {
    if (fresh) this.stale = true;
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.draw();
      });
  }
  private stale = true;

  candles(row: Row): readonly Candle[] {
    return row.market ? this.past.of(row.market, spanOf(this.line.span).step).list : [];
  }
  priceAt(row: Row, t: number): number | null {
    const list = this.candles(row);
    if (!list.length || t < list[0]!.t) return null;
    let lo = 0,
      hi = list.length - 1;
    while (lo < hi) {
      const m = (lo + hi + 1) >> 1;
      if (list[m]!.t <= t) lo = m;
      else hi = m - 1;
    }
    const c = list[lo]!,
      step = list.length > 1 ? list[1]!.t - list[0]!.t : 1,
      f = Math.min(1, Math.max(0, (t - c.t) / step));
    return lo === list.length - 1 ? (markOf(this.now, row) ?? c.c) : c.o + (c.c - c.o) * f;
  }
  worthAtTime(t: number): number | null {
    for (const range of new Set([rangeOf(this.line.span), '1D', '1M', '3M'] as const)) {
      const w = held(this.plug.worth(range, 'everything').read());
      if (!w?.length || t < w[0]!.t) continue;
      const i = w.findIndex((p) => p.t >= t);
      if (i < 0) return w.at(-1)!.v;
      if (i === 0) return w[0]!.v;
      const a = w[i - 1]!,
        b = w[i]!;
      if (b.gap) return null;
      return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
    }
    return null;
  }

  // ---------------------------------------------------------------- what a line says
  private says(r: Row, i: If | null): Said {
    const n = this.now,
      m = this.line.moment,
      mark = markOf(n, r),
      q = r.market ? n.quotes[r.market] : undefined,
      f = figuresOf(n, r);
    const market = r.market ? n.markets.get(r.market) : undefined,
      places = mark ? (market && q ? (market.priceStep(q.mark).split('.')[1]?.length ?? 0) : placesOf(mark)) : 2;
    const price = (v: number | null): string => (v === null ? '' : plain(v, places));
    const then = m.is === 'then' && r.market ? this.priceAt(r, m.t) : null,
      day = q?.change24h ? Number(q.change24h) : null;
    const none = [EMPTY, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY];
    if (r.kind === 'dollars') {
      const where = r.id.slice(8),
        p = n.places.get(where),
        have = n.holdings.get(`USDC|${where}`);
      if (!p || !have) return { cells: none, note: EMPTY };
      if (p.read === 'unknown' || have.value === null)
        return { cells: [EMPTY, ['not known', 'dim'], EMPTY, EMPTY, EMPTY, EMPTY], note: EMPTY };
      const value = toPixel(inCents(have)!),
        open = where === 'trading' && m.is === 'if' && i ? i.trades : 0;
      if (m.is === 'then') {
        const v = this.dollarsAt(where, value, m.t),
          c = v === null ? 0 : value - v;
        return {
          cells: [
            EMPTY,
            v === null ? ['not known', 'dim'] : [dollars(v, 0)],
            EMPTY,
            EMPTY,
            [v === null || Math.abs(c) < 0.5 ? '' : dollars(c, 0, true), where === 'trading' ? tone(c) : 'soft'],
            EMPTY,
          ],
          note: EMPTY,
        };
      }
      return {
        cells: [
          EMPTY,
          [dollars(value + open)],
          EMPTY,
          EMPTY,
          EMPTY,
          m.is === 'now' && !p.stuck.some((s) => s.why === 'check') ? [dollars(Math.min(value, Number(p.mayLeave)))] : EMPTY,
        ],
        note: EMPTY,
      };
    }
    if (mark === null) return { cells: [EMPTY, EMPTY, ['no price', 'dim'], EMPTY, EMPTY, EMPTY], note: EMPTY };
    if (r.kind === 'trade') {
      const p = n.positions.get(r.market!);
      if (!p) return { cells: none, note: EMPTY };
      const size = toPixel(p.size),
        way = p.side === 'long' ? 1 : -1,
        made = Number(p.profit),
        amount: Cell = [plain(size, p.size.split('.')[1]?.length ?? 0)],
        own = (Number(p.entry) * size) / Number(p.leverage),
        of = (v: number): Cell => [own ? pct(v / own, 1) : '', tone(v)];
      const who: Cell = [`In at ${price(Number(p.entry))}${p.openedAt ? `, ${since(p.openedAt)}` : ''}`];
      if (m.is === 'then') {
        if (then === null) return { cells: [amount, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY], note: EMPTY, under: [who, EMPTY, EMPTY] };
        const later = mark / then - 1;
        if (p.openedAt !== null && m.t < p.openedAt)
          return {
            cells: [EMPTY, EMPTY, [price(then)], [pct(later), tone(later)], EMPTY, EMPTY],
            note: ['Not open yet', 'dim'],
            under: [who, EMPTY, EMPTY],
          };
        const was = (then - Number(p.entry)) * size * way;
        return {
          cells: [
            amount,
            [dollars(size * then, 0)],
            [price(then)],
            [pct(later), tone(later)],
            [dollars(made - was, 0, true), tone(made - was)],
            [dollars(was, 0, true), tone(was)],
          ],
          note: EMPTY,
          under: [who, of(was), EMPTY],
        };
      }
      if (m.is === 'if' && i) {
        const e = i.ends.find((x) => x.market === p.market),
          at = e?.price ? toPixel(e.price) : mark * (1 + m.move),
          will = Number(e?.profit ?? made);
        const note: Cell =
          !e || !e.ends
            ? !p.stop && p.fired
              ? ['Stop fired', 'warn']
              : isWithout(p) && will < made
                ? ['No stop', 'warn']
                : ['Stays open', 'dim']
            : e.ends === 'liquidation'
              ? ['Force-closed', 'dn']
              : [`${e.ends === 'stop' ? 'Stop' : 'Target'} closes it`, e.ends === 'stop' ? 'dn' : 'up'];
        return {
          cells: [
            amount,
            [e?.ends ? 'closed' : dollars(size * at, 0), e?.ends ? 'dim' : ''],
            [price(at)],
            [pct(m.move, 1), tone(m.move)],
            [dollars(will - made, 0, true), tone(will - made)],
            [dollars(will, 0, true), tone(will)],
          ],
          note,
          under: [who, of(will), e?.ends ? [`at ${price(at)}`] : EMPTY],
        };
      }
      const near = marksOf(n, r)
          .filter((x) => x.kind === 'stop' || x.kind === 'target')
          .sort((a, b) => Math.abs(a.at) - Math.abs(b.at)),
        c = coverOf(p),
        part = c.is === 'part' ? shareCovered(c, p.size) : null,
        say = (x: (typeof near)[number]): Cell =>
          part && x.kind === 'stop'
            ? [`Stop ${pct(Math.abs(x.at), 1, false)}, ${part} of it`, 'warn']
            : [`${x.kind === 'stop' ? 'Stop' : 'Target'} ${pct(Math.abs(x.at), 1, false)}`],
        gain = p.openedAt && Date.now() - p.openedAt < 86_400_000 ? made : p.day ? Number(p.day) : null;
      const lines: readonly Cell[] =
        p.guardsRead === 'unknown' || (p.guardsRead === 'old' && !p.stop && !p.fired)
          ? [['Stops not read', 'warn']]
          : [...(p.stop ? [] : [[p.fired ? 'Stop fired' : 'No stop', 'warn'] as Cell]), ...near.map(say)];
      return {
        cells: [
          amount,
          [dollars(Number(p.value))],
          [price(mark)],
          [day === null ? '' : pct(day), tone(day)],
          [gain === null ? '' : dollars(gain, 2, true), tone(gain)],
          [dollars(made, 2, true), tone(made)],
        ],
        note: lines[0] ?? EMPTY,
        under: [who, of(made), lines[1] ?? EMPTY],
      };
    }
    if (r.kind === 'done') {
      const t = n.over.get(r.id.slice(5));
      if (!t) return { cells: none, note: EMPTY };
      const won = Number(t.result),
        kept = t.closedAt - t.openedAt,
        how =
          kept < 3_600_000
            ? `${Math.max(1, Math.round(kept / 60_000))} min`
            : kept < 172_800_000
              ? `${Math.round(kept / 3_600_000)} h`
              : `${Math.round(kept / 86_400_000)} days`;
      const ends = { 'by hand': 'You', stop: 'Stop', target: 'Target', liquidation: 'Forced', unknown: '–' }[t.ended];
      return {
        cells: [
          [plain(toPixel(t.size), t.size.split('.')[1]?.length ?? 0)],
          [dollars(toPixel(t.size) * Number(t.entry), 0)],
          [price(Number(t.entry))],
          [price(Number(t.exit))],
          [how, 'soft'],
          [dollars(won, 2, true), tone(won)],
        ],
        note: [`${ends}, ${since(t.closedAt)}`, 'soft'],
      };
    }
    if (r.kind === 'coin') {
      const h = n.coins.get(r.id.slice(5));
      if (!h) return { cells: none, note: EMPTY };
      const { amount, value } = h,
        many: Cell = [money(amount, { places: cmp(amount, '1000') >= 0 ? 0 : cmp(amount, '10') >= 0 ? 2 : 4 })],
        order = marksOf(n, r).sort((a, b) => Math.abs(a.at) - Math.abs(b.at))[0];
      if (m.is === 'then') {
        if (then === null) return { cells: [many, EMPTY, EMPTY, EMPTY, EMPTY, EMPTY], note: EMPTY };
        const since = mark / then - 1,
          old = mul(amount, fromNumber(then), 'half-up'),
          by = value === null ? null : sub(value, old);
        return {
          cells: [many, [dollars(old, 0)], [price(then)], [pct(since), tone(since)], [dollars(by, 0, true), tone(by)], EMPTY],
          note: EMPTY,
        };
      }
      if (m.is === 'if') {
        const by = value === null ? null : mul(value, m.move.toFixed(12), 'half-up');
        return {
          cells: [
            many,
            [dollars(sumKnown(value, by), 0)],
            [price(mark * (1 + m.move))],
            [pct(m.move, 1), tone(m.move)],
            [dollars(by, 0, true), tone(by)],
            EMPTY,
          ],
          note:
            order && (order.kind === 'buy') === m.move < 0 && Math.abs(m.move) >= Math.abs(order.at)
              ? [`${order.kind === 'buy' ? 'Buys' : 'Sells'} at ${price(order.price)}`, 'ink']
              : EMPTY,
        };
      }
      const gain = h.day;
      return {
        cells: [
          many,
          [dollars(h.cents)],
          [price(mark)],
          [day === null ? '' : pct(day), tone(day)],
          [gain === null ? '' : dollars(gain, 2, true), tone(gain)],
          [n.all && value !== null ? pct(toPixel(value) / n.all, 1, false) : '', 'soft'],
        ],
        note: order ? [`${order.kind === 'buy' ? 'Buy' : 'Sell'} ${pct(Math.abs(order.at), 1, false)}`] : EMPTY,
      };
    }
    const traded: Cell = [q?.volume24h ? brief(Number(q.volume24h)) : '', 'soft'],
      usual: Cell = [f?.usual ? `±${pct(Number(f.usual), 1, false)}` : '', 'soft'];
    if (m.is === 'then') {
      if (then === null) return { cells: [traded, usual, EMPTY, EMPTY, EMPTY, EMPTY], note: EMPTY };
      const since = mark / then - 1;
      return { cells: [traded, usual, [price(then)], [pct(since), tone(since)], EMPTY, EMPTY], note: EMPTY };
    }
    if (m.is === 'if')
      return {
        cells: [traded, usual, [price(mark * (1 + m.move))], [pct(m.move, 1), tone(m.move)], EMPTY, EMPTY],
        note: f?.usual && Math.abs(m.move) > 0 ? [`${(Math.abs(m.move) / Number(f.usual)).toFixed(1)} usual days`, 'dim'] : EMPTY,
      };
    const w = f?.week ? Number(f.week) : null,
      mo = f?.month ? Number(f.month) : null,
      big = f?.times ? Number(f.times) : 0;
    return {
      cells: [
        traded,
        usual,
        [price(mark)],
        [day === null ? '' : pct(day), tone(day)],
        [w === null ? '' : pct(w, 1), tone(w)],
        [mo === null ? '' : pct(mo, 1), tone(mo)],
      ],
      note: big >= 2.5 ? [`${big.toFixed(big >= 10 ? 0 : 1)}× usual`, 'soft'] : EMPTY,
    };
  }

  // ---------------------------------------------------------------- drawing
  private draw(): void {
    if (this.stale) {
      this.now = readNow(this.plug);
      this.stale = false;
      const s = spanOf(this.line.span),
        t = Date.now();
      for (const d of this.rows.values())
        if (d.seen && d.row.market) {
          const m = markOf(this.now, d.row);
          if (m) {
            this.past.tick(d.row.market, s.step, m, t);
            if (m !== d.last) d.dirty = true;
          }
        }
      for (const r of this.also) {
        const m = markOf(this.now, r);
        if (m && r.market) this.past.tick(r.market, s.step, m, t);
      }
    }
    const m = this.line.moment,
      i = m.is === 'if' && countedOf(this.plug) === 'all' ? ifAll(this.plug, this.now, m.move, m.only) : null,
      then = this.time();
    this.fit(then.from);
    for (const d of this.rows.values()) {
      if (!d.seen) continue;
      const said = this.says(d.row, i);
      said.cells.forEach((c, k) => this.write(d, k, d.cells[k], c));
      this.write(d, 6, d.note, said.note);
      d.subs.forEach((el, k) => this.write(d, 7 + k, el, said.under?.[k] ?? EMPTY));
      if (d.dirty) {
        d.dirty = false;
        this.picture(d, then);
      }
    }
    for (const [el, h] of this.heads) {
      if (!el.isConnected) {
        this.heads.delete(el);
        continue;
      }
      const w = this.titlesNow(h.kind, h.words);
      w.forEach((t, k) => {
        const c = el.children[k] as HTMLElement | undefined;
        if (c && c.textContent !== t) c.textContent = t;
      });
    }
    this.ahead = i;
    this.drawHead(i, then);
    for (const f of this.drawn) f();
  }
  /** The scale the calm lines share: most of them fill their line with it, the wildest keep their own. */
  private fit(from: number): void {
    const all: number[] = [];
    for (const d of this.rows.values()) {
      if (!d.seen || (d.row.kind !== 'coin' && d.row.kind !== 'watch')) continue;
      let lo = Infinity,
        hi = 0,
        first = 0;
      for (const c of this.candles(d.row)) {
        if (c.t < from) continue;
        first ||= c.o;
        if (c.c < lo) lo = c.c;
        if (c.c > hi) hi = c.c;
      }
      if (first) all.push((hi - lo) / first);
    }
    if (!all.length) return;
    all.sort((a, b) => a - b);
    const to = all[Math.floor(all.length * 0.4)]!;
    if (Math.abs(to / this.scale - 1) > 0.06) {
      this.scale = to;
      for (const d of this.rows.values()) if (d.row.kind !== 'trade') d.dirty = true;
    }
  }
  private been(r: Row, from: number): readonly [number, number, number] | null {
    const list = this.candles(r),
      mark = markOf(this.now, r);
    if (!mark || !list.length) return null;
    let lo = mark,
      hi = mark,
      was = 0;
    for (const c of list) {
      if (c.t < from) continue;
      was ||= c.o;
      if (c.l < lo) lo = c.l;
      if (c.h > hi) hi = c.h;
    }
    return was ? [lo / mark - 1, hi / mark - 1, was / mark - 1] : null;
  }
  private write(d: Drawn, k: number, el: HTMLElement | undefined, [text, c = '']: Cell): void {
    const key = `${c}|${text}`;
    if (!el || d.was[k] === key) return;
    d.was[k] = key;
    el.textContent = text;
    el.className = c;
  }
  private titlesNow(kind: Row['kind'], words: readonly string[]): readonly string[] {
    const m = this.line.moment,
      n = this.now;
    // "Order" says nothing above a column that is empty for every coin.
    if (m.is === 'now')
      return kind === 'coin' && ![...this.rows.values()].some((d) => d.row.kind === 'coin' && marksOf(n, d.row).length)
        ? [...words.slice(0, 6), '']
        : words;
    const t = m.is === 'then';
    if (kind === 'watch') return [words[0]!, words[1]!, t ? 'Price then' : 'Price', t ? 'Since then' : 'Move', '', '', ''];
    if (kind === 'done') return words;
    if (kind === 'dollars') return ['', t ? 'Worth then' : 'Worth', '', '', t ? 'Since, $' : '', '', ''];
    return [
      words[0]!,
      t ? 'Worth then' : 'Worth',
      t ? 'Price then' : 'Price',
      t ? 'Since then' : 'Move',
      t ? 'Since, $' : 'Move, $',
      kind === 'trade' ? (t ? 'Made by then' : 'Would make') : '',
      kind === 'trade' && !t ? 'What happens' : '',
    ];
  }
  private time(): Then {
    const s = spanOf(this.line.span),
      to = Date.now(),
      from = to - s.ms,
      grid: number[] = [],
      d = new Date(from);
    d.setHours(0, 0, 0, 0);
    if (s.id === 'day') {
      for (let t = d.getTime(); t < to; t += s.grid) if (t > from) grid.push(t);
    } else if (s.id === 'quarter' || s.id === 'year') {
      d.setDate(1);
      while (d.getTime() < to) {
        if (d.getTime() > from) grid.push(d.getTime());
        d.setMonth(d.getMonth() + 1);
      }
    } else {
      if (s.id === 'month') d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      while (d.getTime() < to) {
        if (d.getTime() > from) grid.push(d.getTime());
        d.setDate(d.getDate() + (s.id === 'month' ? 7 : 1));
      }
    }
    return { from, to, grid };
  }
  private picture(d: Drawn, t: Then): void {
    const { past: then, ahead: W2 } = this.shape,
      H = this.shape.rows[d.row.kind],
      p = pen(d.canvas, then + W2, H),
      r = d.row,
      n = this.now,
      mark = markOf(n, r);
    d.last = mark ?? 0;
    if (r.kind === 'dollars') {
      const where = r.id.slice(8);
      kept(p, then, t, this.dollarsLine(where, t), this.flows(where, t.from), this.scale);
      return;
    }
    const gone = r.kind === 'done' ? n.over.get(r.id.slice(5)) : undefined;
    if (gone) {
      past(
        p,
        then,
        t,
        {
          list: this.candles(r),
          base: Number(gone.entry),
          since: gone.openedAt,
          until: gone.closedAt,
          short: gone.side === 'short',
          last: mark,
          fills: [],
        },
        4,
        1.25,
      );
      ahead(p, then, W2, {
        marks: [],
        been: null,
        side: null,
        ...(mark ? { over: { from: Number(gone.entry) / mark - 1, to: Number(gone.exit) / mark - 1, won: Number(gone.result) > 0 } } : {}),
      });
      return;
    }
    const pos = r.kind === 'trade' ? n.positions.get(r.market!) : undefined,
      list = this.candles(r),
      first = list.find((c) => c.t >= t.from),
      coin = r.kind === 'coin' ? n.coins.get(r.id.slice(5)) : undefined,
      bought = coin?.bought && coin.bought.at > t.from ? coin.bought : undefined;
    past(
      p,
      then,
      t,
      {
        list,
        base: pos ? Number(pos.entry) : bought ? toPixel(bought.price) : (first?.o ?? null),
        since: pos?.openedAt && pos.openedAt > t.from ? pos.openedAt : (bought?.at ?? null),
        short: pos?.side === 'short',
        last: mark,
        fills: r.kind === 'trade' ? this.fills(r.market!, t.from) : [],
        ...(r.kind === 'trade' ? {} : { calm: this.scale }),
      },
      r.kind === 'trade' ? 6 : 4,
      r.kind === 'trade' ? 1.5 : 1.25,
    );
    ahead(p, then, W2, { marks: marksOf(n, r), been: this.been(r, t.from), side: pos?.side ?? null });
  }
  private own(range: 'trading' | 'everything', from: number): readonly { t: number; v: number; gap?: true }[] {
    const s = this.line.span,
      day = Date.now() - from < 86_400_000 * 1.01;
    return held(this.plug.worth(day ? '1D' : rangeOf(s === 'day' ? 'week' : s), range).read()) ?? [];
  }
  /** What lay in one place of the dollars at that time. The wallet and the spending money only change when something is moved. */
  dollarsAt(where: string, value: number, t: number): number | null {
    if (where !== 'trading') return value - this.flows(where, t).reduce((s, f) => s + f.v, 0);
    const w = this.own('trading', Date.now() - spanOf(this.line.span).ms);
    if (!w.length || t < w[0]!.t) return null;
    const i = w.findIndex((p) => p.t >= t);
    if (i <= 0) return i ? value : w[0]!.v;
    const a = w[i - 1]!,
      b = w[i]!;
    if (b.gap) return null;
    return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
  }
  private dollarsLine(where: string, t: Then): { t: number; v: number }[] {
    const amount = this.now.holdings.get(`USDC|${where}`)?.value;
    if (amount == null) return [];
    const value = toPixel(amount);
    if (where === 'trading')
      return [...this.own('trading', t.from).filter((p) => p.t >= t.from && p.t < t.to && p.v > 0), { t: t.to, v: value }];
    const steps = this.flows(where, t.from);
    let v = value - steps.reduce((s, f) => s + f.v, 0);
    const out = [{ t: t.from, v }];
    for (const f of steps) {
      out.push({ t: f.t, v });
      v += f.v;
      out.push({ t: f.t, v });
    }
    return [...out, { t: t.to, v }];
  }
  /** Money that came to or left this place, with what it did to it. */
  private flows(where: string, from: number): { t: number; v: number }[] {
    const over = ['came back', 'stopped', 'not credited', 'needs you'],
      out: { t: number; v: number }[] = [];
    for (const m of held(this.plug.money?.moves.read()) ?? []) {
      const at = m.endedAt ?? m.startedAt;
      if (at < from || over.includes(m.state)) continue;
      // What is still on its way hasn't come yet, so it can't be taken back either.
      if ('where' in m.to && m.to.where === where) {
        if (m.state === 'arrived' && !m.elsewhere) out.push({ t: at, v: toPixel(m.arrives ?? m.amount) });
      } else if ('where' in m.from && m.from.where === where && m.startedAt >= from) out.push({ t: m.startedAt, v: -toPixel(m.amount) });
    }
    return out.sort((a, b) => a.t - b.t);
  }
  /** What the person did around that time, in words. */
  private near(t: number): string | null {
    const wide = spanOf(this.line.span).ms / 60,
      all = (held(this.plug.events.read()) ?? [])
        .filter((e) => e.what !== 'funding' && e.what !== 'fee' && Math.abs(e.at - t) < wide)
        .sort((a, b) => Math.abs(a.at - t) - Math.abs(b.at - t))
        .slice(0, 3);
    return all.length ? `Around then: ${all.map((e) => `${e.words} ${timeWord(e.at)}`).join(', ')}.` : null;
  }
  private fills(market: string, from: number): { t: number; p: number; buy: boolean }[] {
    const all = held(this.plug.fills.read()) ?? [],
      out: { t: number; p: number; buy: boolean }[] = [];
    // Over a month the marks of earlier trades would only be dust: there the picture keeps those of the open one.
    if (this.line.span === 'month' || this.line.span === 'quarter')
      from = Math.max(from, (this.now.positions.get(market)?.openedAt ?? 0) - 60_000);
    for (const f of all) {
      if (f.at < from) break;
      if (f.market !== market) continue;
      const last = out.at(-1);
      if (last && last.buy === (f.side === 'buy') && Math.abs(last.t - f.at) < 600_000) continue;
      out.push({ t: f.at, p: toPixel(f.price), buy: f.side === 'buy' });
    }
    return out;
  }
  private drawHead(i: If | null, t: Then): void {
    const p = this.parts;
    if (!p) return;
    const n = this.now,
      m = this.line.moment,
      { past: W1, ahead: W2, head: H } = this.shape,
      mid = placeOf(0, W1, W2),
      put = (el: HTMLElement, text: string, c = ''): void => {
        if (el.textContent !== text) el.textContent = text;
        if (el.className !== c) el.className = c;
      };
    // the line itself
    const x = m.is === 'then' ? ((m.t - t.from) / (t.to - t.from)) * W1 : m.is === 'if' ? placeOf(m.move, W1, W2) : W1;
    p.rule.style.transform = `translateX(${Math.round(x * devicePixelRatio) / devicePixelRatio}px)`;
    p.rule.dataset.is = m.is;
    if (m.is === 'if') {
      p.veil.hidden = false;
      p.veil.style.left = `${Math.min(x, mid)}px`;
      p.veil.style.width = `${Math.abs(x - mid)}px`;
    } else if (m.is === 'then') {
      p.veil.hidden = false;
      p.veil.style.left = `${x}px`;
      p.veil.style.width = `${W1 - x}px`;
    } else p.veil.hidden = true;
    const own = this.room === 'home' || this.room === 'alone',
      whole = !own ? null : m.is === 'then' ? this.worthAtTime(m.t) : m.is === 'if' && i ? n.all + i.change : null,
      says =
        m.is === 'then'
          ? stamp(m.t, this.line.span)
          : m.is === 'if'
            ? Math.abs(m.move) < 0.0005
              ? '0%'
              : pct(m.move, Math.abs((m.move * 100) % 1) > 0.05 ? 1 : 0)
            : 'Now';
    put(p.tag, whole === null ? says : `${says}   ${dollars(whole, 0)}`, 'tag');
    const half2 = p.tag.offsetWidth / 2;
    p.tag.style.transform = `translateX(${Math.max(-x, Math.min(W1 + W2 - x - 2 * half2, -half2))}px)`;
    // the words
    const split = own ? this.splitOwn(i) : this.splitMarket();
    split.forEach((line, y) =>
      line.forEach(([text, c = ''], x2) => {
        const el = p.split.children[y]?.children[x2] as HTMLElement | undefined;
        if (el) put(el, text, c);
      }),
    );
    if (!own) this.sayMarket(p, put);
    else if (m.is === 'then') {
      const v = this.worthAtTime(m.t);
      put(p.when, 'Everything you had then');
      put(p.total, v === null ? 'Not known' : dollars(v, 0), v === null ? 'none' : '');
      const c = v === null ? null : n.all - v;
      put(p.change, c === null ? '' : `${dollars(c, 0, true)} since then`, tone(c));
      put(p.words, this.near(m.t) ?? this.thenSays);
    } else if (m.is === 'if' && i) {
      put(p.when, moveWord(m.move));
      put(p.total, dollars(n.all + i.change, 0));
      put(p.change, `${dollars(i.change, 0, true)}  ${n.all ? pct(i.change / n.all, 1) : ''}`, tone(i.change));
      const of = (e: string): string[] => i.ends.filter((q) => q.ends === e).map((q) => n.markets.get(q.market)?.base ?? q.market),
        stops = of('stop'),
        targets = of('target'),
        gone = of('liquidation'),
        bare = [...n.positions.values()]
          .filter((q) => isWithout(q) && (q.side === 'long') === m.move < 0)
          .map((q) => n.markets.get(q.market)?.base ?? q.market);
      const list = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : (l[0] ?? ''));
      put(
        p.words,
        [
          gone.length ? `${list(gone)} would be force-closed.` : '',
          i.unsure ? 'A forced close can’t be ruled out.' : '',
          stops.length ? `${list(stops)} close${stops.length > 1 ? '' : 's'} at ${stops.length > 1 ? 'their stops' : 'its stop'}.` : '',
          targets.length
            ? `${list(targets)} reach${targets.length > 1 ? '' : 'es'} ${targets.length > 1 ? 'their targets' : 'its target'}.`
            : '',
          bare.length ? `${list(bare)} ha${bare.length > 1 ? 've' : 's'} no stop and keep${bare.length > 1 ? '' : 's'} losing.` : '',
          !gone.length && !i.unsure && !stops.length && !targets.length && !bare.length ? 'No stop and no target is reached.' : '',
        ]
          .filter(Boolean)
          .join(' '),
        bare.length || gone.length ? 'warn' : '',
      );
    } else {
      const c = held(this.plug.change('1D', 'everything').read()),
        by = c ? toPixel(exactGain(c)) : null,
        share = c ? shareOf(c) : null;
      put(p.when, 'Everything you have');
      put(p.total, dollars(n.all));
      put(
        p.change,
        by === null || !c || (Math.abs(by) < 0.005 && !n.positions.size)
          ? ''
          : `${dollars(by, 2, true)}  ${share ? percent(share) : ''} in 24h`,
        tone(by),
      );
      const l = held(this.plug.leaving?.read()),
        bare = l?.bare.map((id) => n.markets.get(id)?.base ?? id) ?? [];
      put(
        p.words,
        !n.positions.size
          ? n.all
            ? `${n.coins.size ? 'You can leave it alone. ' : ''}No trade is open.`
            : ''
          : bare.length
            ? l!.bare.some((id) => n.positions.get(id)?.fired || n.positions.get(id)?.stop)
              ? `Don’t leave it alone yet. ${l!.words}`
              : `Don’t leave it alone yet: ${bare.join(' and ')} ha${bare.length > 1 ? 've' : 's'} no stop.`
            : 'You can leave it alone. Every trade has its stop.',
        bare.length ? 'warn' : '',
      );
    }
    if (!this.headDirty && Date.now() - this.worthAt < 1000) return;
    this.headDirty = false;
    this.worthAt = Date.now();
    this.headPicture(p, t, W1, W2, H);
  }
  /** Where everything lies, and what each part did today. The three add up to the figure above them. */
  private splitOwn(i: If | null): readonly (readonly Cell[])[] {
    const n = this.now,
      m = this.line.moment;
    let trading: Dec | null = '0',
      coins: Dec | null = '0',
      dollar: Dec | null = '0',
      day: Dec | null = '0';
    for (const h of n.holdings.values())
      if (h.asset === 'USDC') {
        if (h.where === 'trading') trading = sumKnown(trading, inCents(h));
        else dollar = sumKnown(dollar, inCents(h));
      }
    for (const h of n.coins.values()) {
      day = sumKnown(day, h.day);
      if (m.is === 'then') {
        const d = this.rows.get(`coin:${h.asset}`),
          at = d ? this.priceAt(d.row, m.t) : null;
        coins = sumKnown(coins, at === null ? null : mul(h.amount, fromNumber(at), 'half-up'));
      } else coins = sumKnown(coins, m.is === 'if' && h.value !== null ? mul(h.value, add('1', m.move.toFixed(12)), 'half-up') : h.cents);
    }
    const today = held(this.plug.change('1D', 'everything').read());
    if (today) day = today.coins;
    const open = today
        ? add(today.trading, today.funding, today.fees)
        : [...n.positions.values()].reduce<Dec | null>((x, p) => sumKnown(x, p.day), '0'),
      whole = m.is === 'now' ? 2 : 0;
    if (m.is === 'then') {
      const since = [...this.rows.values()]
          .flatMap(({ row }) => {
            const at = row.kind === 'coin' ? this.priceAt(row, m.t) : null,
              mark = markOf(n, row);
            return at && mark ? [{ s: row.symbol, v: mark / at - 1 }] : [];
          })
          .sort((a, b) => b.v - a.v),
        a = since[0],
        b = since.at(-1);
      return [
        [['Today’s coins, then'], [dollars(coins, 0)], EMPTY],
        a && b && a !== b ? [['Best since'], [a.s], [pct(a.v, 1), tone(a.v)]] : [EMPTY, EMPTY, EMPTY],
        a && b && a !== b ? [['Worst since'], [b.s], [pct(b.v, 1), tone(b.v)]] : [EMPTY, EMPTY, EMPTY],
      ];
    }
    if (m.is === 'if' && i)
      return [
        [['Coins'], [dollars(coins, 0)], [dollars(i.change - i.trades, 0, true), tone(i.change - i.trades)]],
        [
          ['Trading account'],
          [dollars(trading === null ? null : toPixel(trading) + i.trades, 0)],
          [dollars(i.trades, 0, true), tone(i.trades)],
        ],
        [['Wallet, spending'], [dollars(dollar, 0)], EMPTY],
      ];
    if (coins === '0' && open === '0' && (trading === '0' || dollar === '0'))
      return [
        [EMPTY, EMPTY, EMPTY],
        [EMPTY, EMPTY, EMPTY],
        [EMPTY, EMPTY, EMPTY],
      ];
    return [
      [['Coins'], [dollars(coins, whole)], [day === null ? '' : dollars(day, 2, true), tone(day)]],
      [['Trading account'], [dollars(trading, whole)], [open === null ? '' : dollars(open, 2, true), tone(open)]],
      [['Wallet, spending'], [dollars(dollar, whole)], EMPTY],
    ];
  }
  private readonly GROUPS: readonly (readonly [string, string])[] = [
    ['crypto', 'Coins'],
    ['stock', 'Shares'],
    ['index', 'Indices'],
  ];
  private splitMarket(): readonly (readonly Cell[])[] {
    const now = this.line.moment.is === 'now';
    return this.GROUPS.map(([id, name]) => {
      const g = this.now.board?.groups.find((x) => x.group === id),
        v = g?.middle ? Number(g.middle) : null;
      return g && now ? [[name], [`${g.rose} up, ${g.fell} down`], [v === null ? '' : pct(v, 1), tone(v)]] : [EMPTY, EMPTY, EMPTY];
    });
  }
  /** Every asset this sheet speaks for, also while it lists only what was found. */
  private here(): readonly Asset[] {
    const all = held(this.plug.daily?.assets.read()) ?? [];
    return this.room === 'markets' ? all : all.filter((a) => (a.group === 'crypto') === (this.room === 'coins'));
  }
  /** The market has no sum of its own, so Bitcoin stands for it, or the S&P 500 where shares stand. */
  private lead(): Row | null {
    const id = this.room === 'shares' ? 'SP500' : 'BTC',
      a = (held(this.plug.daily?.assets.read()) ?? []).find((x) => x.symbol === id);
    if (!a?.main) return null;
    return { id: `lead:${a.id}`, kind: 'watch', market: a.main, asset: a, symbol: a.symbol, name: a.name ?? a.symbol, share: false };
  }
  private sayMarket(p: HeadParts, put: (el: HTMLElement, text: string, c?: string) => void): void {
    const n = this.now,
      m = this.line.moment,
      r = this.lead(),
      q = r?.market ? n.quotes[r.market] : undefined,
      mark = q ? toPixel(q.mark) : null;
    if (!r || mark === null) return;
    const step = (v: number): string => plain(v, placesOf(v));
    if (m.is === 'then') {
      const v = this.priceAt(r, m.t);
      put(p.when, `${r.name} on ${stamp(m.t, this.line.span)}`);
      put(p.total, v === null ? 'Not known' : step(v), v === null ? 'none' : '');
      const c = v ? mark / v - 1 : null;
      put(p.change, c === null ? '' : `${pct(c)} since then`, tone(c));
      put(p.words, 'Each line shows its price of then, and how far it has come since.', 'dim');
      return;
    }
    if (m.is === 'if') {
      put(p.when, moveWord(m.move));
      put(p.total, step(mark * (1 + m.move)));
      put(p.change, `${r.name} ${pct(m.move, 1)}`, tone(m.move));
      put(p.words, 'The last column says how many usual days such a move is.', 'dim');
      return;
    }
    const d = q?.change24h ? Number(q.change24h) : null,
      wild = this.here()
        .flatMap((a) => {
          const v = n.board?.rows[a.id],
            t = v?.counts ? Number(v.times ?? 0) : 0,
            c = a.main ? Number(n.quotes[a.main]?.change24h ?? 0) : 0;
          return t >= 2.5 ? [{ s: a.symbol, t, c }] : [];
        })
        .sort((a, b) => b.t - a.t)
        .slice(0, 3);
    put(p.when, r.name);
    put(p.total, step(mark));
    put(p.change, d === null ? '' : `${pct(d)} in 24h`, tone(d));
    put(
      p.words,
      wild.length
        ? `Far from a usual day: ${wild.map((w) => `${w.s} ${pct(w.c, 1)}`).join(', ')}.`
        : 'Nothing moves much further than on a usual day.',
    );
  }
  private headPicture(h: HeadParts, t: Then, W1: number, W2: number, H: number): void {
    const p = pen(h.canvas, W1 + W2, H),
      n = this.now,
      g = p.g,
      k = p.k;
    const lead = this.room === 'home' || this.room === 'alone' ? null : this.lead();
    if (lead?.market) {
      this.past.want([...this.wants(), { market: lead.market, step: spanOf(this.line.span).step, stays: true }]);
      this.marketPicture(p, t, W1, W2, lead);
      this.axis(h, t, W1, W2);
      return;
    }
    const pts = held(this.plug.worth(rangeOf(this.line.span), 'everything').read()) ?? [];
    // Before the first dollar there is nothing to draw.
    const list: Candle[] = pts
        .slice(
          Math.max(
            0,
            pts.findIndex((q) => q.v > 0),
          ),
        )
        .map((q) => ({ t: q.t, o: q.v, h: q.v, l: q.v, c: q.v, v: 0 })),
      first = list.find((c) => c.t >= t.from),
      seen = list.filter((c) => c.t >= t.from);
    // What there is now stands in the middle of the height and runs through both sides. A point stands for its own moment here, so it is moved one step ahead of what a candle means.
    const cy = p.h / 2,
      drawn = past(
        p,
        W1,
        t,
        {
          list: list.map((c, i) => ({ ...c, c: list[i + 1]?.c ?? c.c })),
          base: first?.c ?? null,
          since: null,
          short: false,
          last: n.all,
          about: n.all,
          fills: [],
        },
        15,
        1.6,
      ),
      X = (mv: number): number => placeOf(mv, W1, W2) * k,
      one = hair(k);
    g.font = `500 ${11 * k}px ${this.letters}`;
    g.textBaseline = 'middle';
    const peaks: [number, number][] = [];
    if (drawn && seen.length > 2)
      for (const e of [seen.reduce((a, b) => (b.c > a.c ? b : a)), seen.reduce((a, b) => (b.c < a.c ? b : a))]) {
        const x = ((e.t - t.from) / (t.to - t.from)) * W1 * k,
          v = drawn.y(e.c),
          top = v < cy,
          s = dollars(e.c, 0),
          w = g.measureText(s).width;
        if (Math.abs(v - cy) < 9 * k) continue;
        peaks.push([x - w / 2, v - 9 * k]);
        g.fillStyle = C.soft;
        g.fillText(
          s,
          Math.max(2 * k, Math.min(W1 * k - w - 34 * k, x - w / 2)),
          Math.max(6 * k, Math.min(p.h - 6 * k, v + (top ? -9 : 9) * k)),
        );
      }
    for (const a of drawn ? this.added : []) {
      if (a.t < t.from || Math.abs(a.v) < n.all * 0.02) continue;
      const x = ((a.t - t.from) / (t.to - t.from)) * W1 * k,
        after = seen.find((q) => q.t >= a.t),
        v = drawn!.y(after?.c ?? n.all),
        long = `${dollars(a.v, 0, true)} ${a.v > 0 ? 'added' : 'taken out'}`,
        s = g.measureText(long).width + 8 * k < x ? long : dollars(a.v, 0, true),
        w = g.measureText(s).width;
      if (w + 8 * k > x) continue;
      const y = Math.max(30 * k, Math.min(p.h - 24 * k, v));
      g.fillStyle = C.soft;
      g.fillText(s, x - w - 7 * k, y);
      g.fillRect(Math.round(x - 4 * k), Math.round(y), Math.round(4 * k), one);
    }
    // Both halves say what they are, right where they begin.
    const c = held(this.plug.change(rangeOf(this.line.span), 'everything').read()),
      by = c ? toPixel(exactGain(c)) : null;
    if (drawn && seen.length > 2 && by !== null) {
      const s = `${spanOf(this.line.span).says}  `,
        w = g.measureText(s).width,
        v = dollars(by, 0, true);
      if (peaks.every(([x, y]) => x > w + 60 * k || y > 20 * k)) {
        g.fillStyle = C.soft;
        g.fillText(s, 2 * k, 9 * k);
        g.fillStyle = by < 0 ? C.dn : C.up;
        g.fillText(v, 2 * k + w, 9 * k);
      }
    }
    // the right side: what is left of everything after a fall or a rise
    if (countedOf(this.plug) !== 'all') {
      g.fillStyle = C.soft;
      g.fillText('Your trades aren’t counted yet', X(-REACH), cy - 11 * k);
      this.axis(h, t, W1, W2);
      return;
    }
    const all: [number, number][] = [];
    for (let j = -40; j <= 40; j++) {
      const mv = (j / 40) * REACH;
      all.push([mv, ifAll(this.plug, n, mv).change]);
    }
    const most = Math.max(...all.map((a) => Math.abs(a[1])), 1),
      y = (v: number): number => cy - (v / most) * (cy - 15 * k);
    if (n.all) level(p, cy, 0, X(REACH), C.level, one);
    if (most > 1) {
      for (const side of [0, 1] as const) {
        g.save();
        g.beginPath();
        g.rect(X(-REACH), side ? cy : 0, X(REACH) - X(-REACH), cy);
        g.clip();
        g.beginPath();
        all.forEach(([mv, v], j) => (j ? g.lineTo(X(mv), y(v)) : g.moveTo(X(mv), y(v))));
        g.lineWidth = Math.max(1, 1.6 * k);
        g.lineJoin = 'round';
        g.strokeStyle = side ? C.dn : C.up;
        g.stroke();
        g.lineTo(X(REACH), cy);
        g.lineTo(X(-REACH), cy);
        g.closePath();
        g.globalAlpha = 0.11;
        g.fillStyle = side ? C.dn : C.up;
        g.fill();
        g.restore();
      }
      // Each stop and each target of theirs, where the price of its own trade gets there.
      for (const [id, q] of n.positions)
        for (const [e, c] of [
          [q.stop, C.dn],
          [q.target, C.up],
        ] as const) {
          const at = e ? Number(e.trigger) / toPixel(n.quotes[id]?.mark ?? q.mark) - 1 : 9;
          if (Math.abs(at) < REACH) {
            g.fillStyle = c;
            g.fillRect(Math.round(X(at)) - (one >> 1), Math.round(cy - 4 * k), Math.max(one, Math.round(1.4 * k)), Math.round(8 * k));
          }
        }
      g.fillStyle = C.soft;
      g.fillText(W2 < 300 ? 'If all prices move' : 'If every price moves, you make', X(-REACH), 29 * k);
      const a = dollars(all[0]![1], 0, true),
        b = dollars(all.at(-1)![1], 0, true),
        low = y(all[0]![1]),
        high = y(all.at(-1)![1]);
      g.fillText(a, X(-REACH), Math.max(6 * k, Math.min(p.h - 6 * k, low + (low > cy ? 9 : -9) * k)));
      g.fillText(b, X(REACH) - g.measureText(b).width, Math.max(6 * k, Math.min(p.h - 6 * k, high + (high > cy ? 9 : -9) * k)));
    } else if (n.all && n.markets.size) {
      g.fillStyle = C.soft;
      g.fillText('No price can touch your dollars', X(-REACH), cy - 11 * k);
    }
    this.axis(h, t, W1, W2);
  }
  /** On the right: how many of them moved how far today, on the same scale as the line. */
  private marketPicture(p: ReturnType<typeof pen>, t: Then, W1: number, W2: number, lead: Row): void {
    const { g, k } = p,
      list = this.candles(lead),
      first = list.find((c) => c.t >= t.from);
    const drawn = past(
      p,
      W1,
      t,
      { list, base: first?.o ?? null, since: null, short: false, last: markOf(this.now, lead), fills: [] },
      13,
      1.6,
    );
    void drawn;
    const bins = new Map<number, number>(),
      step = 0.01,
      X = (mv: number): number => placeOf(mv, W1, W2) * k;
    let most = 1;
    for (const a of this.here()) {
      const c = a.main ? this.now.quotes[a.main]?.change24h : null;
      if (!c) continue;
      const v = Math.max(-REACH, Math.min(REACH - 1e-6, Number(c))),
        b = Math.floor(v / step);
      const n = (bins.get(b) ?? 0) + 1;
      bins.set(b, n);
      most = Math.max(most, n);
    }
    const one = Math.max(1, Math.round(k)),
      foot = p.h - Math.round(2 * k);
    for (const [b, n] of bins) {
      const x = Math.round(X(b * step)),
        w = Math.max(1, Math.round(X((b + 1) * step)) - x - one),
        high = Math.max(one, Math.round((n / most) * (p.h - 26 * k)));
      g.fillStyle = b < 0 ? C.dn : C.up;
      g.globalAlpha = 0.75;
      g.fillRect(x, foot - high, w, high);
      g.globalAlpha = 1;
    }
    level(p, foot, X(-REACH), X(REACH), C.axis);
    g.font = `460 ${12 * k}px Inter`;
    g.textBaseline = 'middle';
    g.fillStyle = C.soft;
    const say = 'How many moved how far in 24h';
    g.fillText(say, X(REACH) - g.measureText(say).width, 9 * k);
  }
  private axis(h: HeadParts, t: Then, W1: number, W2: number): void {
    const k = devicePixelRatio,
      X = (mv: number): number => placeOf(mv, W1, W2) * k;
    const ax = pen(h.axis, W1 + W2, 22),
      q = ax.g;
    q.font = `500 ${11 * k}px ${this.letters}`;
    q.textBaseline = 'middle';
    q.fillStyle = C.soft;
    let end = 0;
    for (const x of t.grid) {
      const s = this.line.span === 'day' && new Date(x).getHours() ? timeWord(x) : dayWord(x),
        at = ((x - t.from) / (t.to - t.from)) * W1 * k,
        w = q.measureText(s).width;
      upright(ax, at, 0, ax.h, C.grid);
      if (at + 5 * k < end || at + w + 40 * k > W1 * k) continue;
      q.fillStyle = C.soft;
      q.fillText(s, at + 5 * k, ax.h / 2);
      end = at + w + 12 * k;
    }
    for (const mv of W2 < 300 ? [-0.2, 0, 0.2] : [-0.2, -0.1, 0, 0.1, 0.2]) {
      const s = pct(mv, 0),
        w = q.measureText(s).width,
        at = X(mv);
      q.fillStyle = C.soft;
      q.fillText(s, mv === -0.2 ? at : mv === 0.2 ? at - w : at - w / 2, ax.h / 2);
    }
  }
}
