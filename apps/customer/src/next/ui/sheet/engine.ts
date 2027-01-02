/** Keeps the figures beside the timeline current and draws the account history when a header is mounted. */
import { toPixel } from '../../base/dec.ts';
import { away, onAway } from '../../base/windows.ts';
import type { Candle, Plug } from '../../plug.ts';
import { held } from './figures.ts';
import { Histories, type Want } from './histories.ts';
import { rangeOf, spanOf, type Line } from './moment.ts';
import { countedOf, ifAll, markOf, readNow, type If, type Now, type Row } from './rows.ts';

export interface Shape {
  past: number;
  ahead: number;
  head: number;
}
export interface HeadParts {
  words: HTMLElement;
  canvas: HTMLCanvasElement;
  axis: HTMLCanvasElement;
  tag: HTMLElement;
  rule: HTMLElement;
  veil: HTMLElement;
}

/** What draws the line itself. It comes with the page that shows it: the figures beside the line need none of it. */
export type DrawHead = (e: Engine, parts: HeadParts, ahead: If | null) => void;

export class Engine {
  readonly plug: Plug;
  readonly line: Line;
  now: Now;
  readonly past: Histories;
  private parts: HeadParts | null = null;
  private drawHead: DrawHead | null = null;
  shape: Shape = { past: 600, ahead: 360, head: 120 };
  /** What every price moving would do, while the line stands there. */
  ahead: If | null = null;
  /** Called after every drawing, for figures that stand outside the sheet. */
  readonly drawn = new Set<() => void>();
  /** Market histories needed for the figures at the selected time. */
  private following: readonly Row[] = [];
  readonly letters: string;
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
  /** The picture of the line no longer fits what is known. */
  headDirty = true;
  private span = '';
  /** When that picture was drawn last. */
  worthAt = 0;

  constructor(plug: Plug, line: Line, letters = 'Inter', startOpen = true) {
    this.plug = plug;
    this.line = line;
    this.letters = letters;
    this.closed = !startOpen;
    this.now = readNow(plug);
    this.past = new Histories(plug, () => this.go());
    const lang = this.letters;
    if (startOpen) this.open();
    // A picture drawn before its letters are there would keep the wrong ones.
    void Promise.all([`500 11px ${lang}`, `460 12px ${lang}`].map((f) => document.fonts.load(f))).then(() => {
      if (this.closed) return;
      this.headDirty = true;
      this.go();
    });
  }
  /** Reconnect the feeds and redraw the timeline when its room becomes visible again. */
  open(): void {
    if (!this.closed && this.offs.length > 0) return;
    this.closed = false;
    const { plug, line } = this;
    this.offs.push(
      onAway(() => {
        if (!away()) this.go(true);
      }),
    );
    const idle = (): boolean => !this.parts && !this.following.length && !this.drawn.size;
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
          this.headDirty = true;
          this.want();
        }
        this.go();
      }),
    );
    if (this.parts && this.headOffs.length === 0) this.attachHead();
    this.slow = window.setInterval(() => {
      if (away() || idle()) {
        this.stale = true;
        return;
      }
      this.headDirty = true;
      this.go(true);
    }, 15_000);
    this.headDirty = true;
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
    this.past.close();
  }
  resize(shape: Shape): void {
    this.shape = shape;
    this.headDirty = true;
    this.go();
  }

  private attachHead(): void {
    const redraw = () => {
      this.headDirty = true;
      this.go();
    };
    for (const range of ['3M', '1D'] as const) this.headOffs.push(this.plug.worth(range, 'everything').watch(redraw));
    // It answers after the trades do, and the words under the line rest on it.
    for (const l of [this.plug.leaving, this.plug.also]) if (l) this.headOffs.push(l.watch(() => this.go(true)));
  }
  private detachHead(): void {
    for (const off of this.headOffs.splice(0)) off();
  }
  head(parts: HeadParts | null, draw: DrawHead | null): void {
    if (!parts) this.detachHead();
    else if (!this.parts || this.headOffs.length === 0) this.attachHead();
    this.parts = parts;
    this.drawHead = draw;
    this.headDirty = true;
    this.go();
  }

  follow(rows: readonly Row[]): void {
    this.following = rows;
    this.want();
    this.go(true);
  }
  private want(): void {
    const s = spanOf(this.line.span),
      seen = new Set<string>(),
      wants: Want[] = [];
    for (const { market } of this.following) {
      if (!market || seen.has(market)) continue;
      seen.add(market);
      wants.push({ market, step: s.step, from: Date.now() - s.ms });
    }
    this.past.want(wants);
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
      if (b.gap || b.thin) return null;
      return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
    }
    return null;
  }

  // ---------------------------------------------------------------- drawing
  private draw(): void {
    if (this.stale) {
      this.now = readNow(this.plug);
      this.stale = false;
      const s = spanOf(this.line.span),
        t = Date.now();
      for (const r of this.following) {
        const m = markOf(this.now, r);
        if (m && r.market) this.past.tick(r.market, s.step, m, t);
      }
    }
    const m = this.line.moment,
      i = m.is === 'if' && countedOf(this.plug) === 'all' ? ifAll(this.plug, this.now, m.move, m.only) : null;
    this.ahead = i;
    if (this.parts) this.drawHead?.(this, this.parts, i);
    for (const f of this.drawn) f();
  }
  private trading(from: number): readonly { t: number; v: number; gap?: true }[] {
    const s = this.line.span,
      day = Date.now() - from < 86_400_000 * 1.01;
    return held(this.plug.worth(day ? '1D' : rangeOf(s === 'day' ? 'week' : s), 'trading').read()) ?? [];
  }
  /** What lay in one place of the dollars at that time. The wallet and the spending money only change when something is moved. */
  dollarsAt(where: string, value: number, t: number): number | null {
    if (where !== 'trading') return value - this.flows(where, t).reduce((s, f) => s + f.v, 0);
    const w = this.trading(Date.now() - spanOf(this.line.span).ms);
    if (!w.length || t < w[0]!.t) return null;
    const i = w.findIndex((p) => p.t >= t);
    if (i <= 0) return i ? value : w[0]!.v;
    const a = w[i - 1]!,
      b = w[i]!;
    if (b.gap) return null;
    return a.v + ((b.v - a.v) * (t - a.t)) / (b.t - a.t || 1);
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
      } else if ('where' in m.from && m.from.where === where && m.startedAt >= from) {
        // What is only held or set aside there hasn't left it.
        const left = toPixel(m.amount) - toPixel(m.waits ?? '0');
        if (left !== 0) out.push({ t: m.startedAt, v: -left });
      }
    }
    return out.sort((a, b) => a.t - b.t);
  }
}
