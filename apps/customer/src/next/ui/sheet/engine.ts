/** Keeps the figures beside the timeline current and draws the account history when a header is mounted. */
import { alsoNow } from '../../base/also.ts';
import { noneOpen } from '../../base/also-said.ts';
import { coverOf } from '../../base/cover.ts';
import { isWithout } from '../../base/fired.ts';
import { toPixel } from '../../base/dec.ts';
import { exactGain } from '../../base/made.ts';
import { away, onAway } from '../../base/windows.ts';
import type { Candle, Plug } from '../../plug.ts';
import { C, hair, level, past, pen, upright, type Then } from './draw.ts';
import { dollars, held, pct } from './figures.ts';
import { Histories, type Want } from './histories.ts';
import { dayWord, placeOf, rangeOf, REACH, spanOf, stamp, timeWord, type Line } from './moment.ts';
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

export class Engine {
  readonly plug: Plug;
  readonly line: Line;
  now: Now;
  readonly past: Histories;
  private parts: HeadParts | null = null;
  shape: Shape = { past: 600, ahead: 360, head: 120 };
  /** What every price moving would do, while the line stands there. */
  ahead: If | null = null;
  /** Called after every drawing, for figures that stand outside the sheet. */
  readonly drawn = new Set<() => void>();
  /** Market histories needed for the figures at the selected time. */
  private following: readonly Row[] = [];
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
  head(parts: HeadParts | null): void {
    if (!parts) this.detachHead();
    else if (!this.parts || this.headOffs.length === 0) this.attachHead();
    this.parts = parts;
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
    if (this.parts) this.drawHead(this.parts, i, this.time());
    for (const f of this.drawn) f();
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
  /** What the person did around that time, in words. */
  private near(t: number): string | null {
    const wide = spanOf(this.line.span).ms / 60,
      all = (held(this.plug.events.read()) ?? [])
        .filter((e) => e.what !== 'funding' && e.what !== 'fee' && Math.abs(e.at - t) < wide)
        .sort((a, b) => Math.abs(a.at - t) - Math.abs(b.at - t))
        .slice(0, 3);
    return all.length ? `Around then: ${all.map((e) => `${e.words} ${timeWord(e.at)}`).join(', ')}.` : null;
  }
  private drawHead(p: HeadParts, i: If | null, t: Then): void {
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
    const whole = m.is === 'then' ? this.worthAtTime(m.t) : m.is === 'if' && i ? n.all + i.change : null,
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
    if (m.is === 'then') {
      put(p.words, this.near(m.t) ?? this.thenSays);
    } else if (m.is === 'if' && i) {
      const of = (e: string): string[] => i.ends.filter((q) => q.ends === e).map((q) => n.markets.get(q.market)?.base ?? q.market),
        stops = of('stop'),
        targets = of('target'),
        gone = of('liquidation'),
        bare = [...n.positions.values()]
          .filter((q) => isWithout(q) && (q.side === 'long') === m.move < 0)
          .map((q) => n.markets.get(q.market)?.base ?? q.market);
      const list = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : (l[0] ?? ''));
      const hasShort = [...n.positions.values()].some((q) => q.side === 'short');
      const guard = hasShort ? 'auto-close' : 'auto-sell';
      put(
        p.words,
        [
          gone.length ? `${list(gone)} would be force-closed.` : '',
          i.unsure ? 'A forced close can’t be ruled out.' : '',
          stops.length
            ? `${list(stops)} close${stops.length > 1 ? '' : 's'} at ${stops.length > 1 ? `their ${guard}s` : `its ${guard}`}.`
            : '',
          targets.length
            ? `${list(targets)} reach${targets.length > 1 ? '' : 'es'} ${targets.length > 1 ? 'their targets' : 'its target'}.`
            : '',
          bare.length ? `${list(bare)} ha${bare.length > 1 ? 've' : 's'} no ${guard} and keep${bare.length > 1 ? '' : 's'} losing.` : '',
          !gone.length && !i.unsure && !stops.length && !targets.length && !bare.length ? `No ${guard} and no target is reached.` : '',
        ]
          .filter(Boolean)
          .join(' '),
        bare.length || gone.length ? 'warn' : '',
      );
    } else {
      const said = this.aloneSays();
      put(p.words, said.words, said.warn ? 'warn' : '');
    }
    if (!this.headDirty && Date.now() - this.worthAt < 1000) return;
    this.headDirty = false;
    this.worthAt = Date.now();
    this.headPicture(p, t, W1, W2, H);
  }
  /** Whether the trades can be left alone, in words. What wasn't read is no "none" and no "every": then it says so instead. */
  private aloneSays(): { words: string; warn?: true } {
    const { positions, positionsRead, markets, all } = this.now,
      trades = [...positions.values()];
    if (!trades.length && !all) return { words: '' };
    if (positionsRead !== 'known')
      return { words: positionsRead === 'loading' ? 'Reading your trades…' : 'Your trades can’t be read right now.' };
    if (!trades.length) return { words: noneOpen(alsoNow(this.plug.also?.read()), 'No trade is open.', 'No trade of your own is open.') };
    const guard = trades.some((q) => q.side === 'short') ? 'auto-close' : 'auto-sell',
      unread = { words: `Your ${guard}s can’t be read right now.` },
      l = this.plug.leaving?.read();
    if (!l) return { words: '' };
    if (l.is === 'loading') return { words: `Reading your ${guard}s…` };
    if (l.is !== 'known') return unread;
    const { bare, words } = l.value;
    if (bare.length) {
      // One that covers a part, or that fired, is no "none": what stays at the exchange has the words for it.
      const some = bare.some((id) => {
        const q = positions.get(id);
        return q && !isWithout(q);
      });
      const names = bare.map((id) => markets.get(id)?.base ?? id);
      return {
        words: some
          ? `Don’t leave it alone yet. ${words}`
          : `Don’t leave it alone yet: ${names.join(' and ')} ha${names.length > 1 ? 've' : 's'} no ${guard}.`,
        warn: true,
      };
    }
    if (trades.some((q) => q.guardsRead !== 'known')) return unread;
    // What is known of the trades may be newer than `leaving`: one that has just opened isn't in it yet.
    return { words: trades.every((q) => coverOf(q).is === 'whole') ? `Every trade has its ${guard}.` : '' };
  }
  private headPicture(h: HeadParts, t: Then, W1: number, W2: number, H: number): void {
    const p = pen(h.canvas, W1 + W2, H),
      n = this.now,
      g = p.g,
      k = p.k;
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
          last: n.all,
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
      by = c && !c.misses ? toPixel(exactGain(c)) : null;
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
