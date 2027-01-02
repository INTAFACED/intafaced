/** The picture of Home's one line with its words, for the page that shows it: what was, what stands now, and what each move of the prices would make. */
import { alsoNow } from '../../base/also.ts';
import { noneOpen } from '../../base/also-said.ts';
import { coverOf } from '../../base/cover.ts';
import { isWithout } from '../../base/fired.ts';
import { toPixel } from '../../base/dec.ts';
import { exactGain } from '../../base/made.ts';
import type { Candle } from '../../plug.ts';
import { C, hair, level, past, pen, upright, type Then } from './draw.ts';
import type { DrawHead, Engine, HeadParts } from './engine.ts';
import { dollars, held, pct } from './figures.ts';
import { dayWord, placeOf, rangeOf, REACH, spanOf, stamp, timeWord } from './moment.ts';
import { countedOf, ifAll } from './rows.ts';

function timeOf(e: Engine): Then {
  const s = spanOf(e.line.span),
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
/** What the person did around that time, in words. */
function near(e: Engine, t: number): string | null {
  const wide = spanOf(e.line.span).ms / 60,
    all = (held(e.plug.events.read()) ?? [])
      .filter((e) => e.what !== 'funding' && e.what !== 'fee' && Math.abs(e.at - t) < wide)
      .sort((a, b) => Math.abs(a.at - t) - Math.abs(b.at - t))
      .slice(0, 3);
  return all.length ? `Around then: ${all.map((e) => `${e.words} ${timeWord(e.at)}`).join(', ')}.` : null;
}
export const drawHead: DrawHead = (e, p, i) => {
  const t = timeOf(e);
  const n = e.now,
    m = e.line.moment,
    { past: W1, ahead: W2, head: H } = e.shape,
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
  const whole = m.is === 'then' ? e.worthAtTime(m.t) : m.is === 'if' && i && !n.apart ? n.all + i.change : null,
    says =
      m.is === 'then'
        ? stamp(m.t, e.line.span)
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
    put(p.words, near(e, m.t) ?? e.thenSays);
  } else if (m.is === 'if' && i) {
    const of = (e: string): string[] => i.ends.filter((q) => q.ends === e).map((q) => n.markets.get(q.market)?.base ?? q.market),
      stops = of('stop'),
      targets = of('target'),
      gone = of('liquidation'),
      bare = [...n.positions.values()]
        .filter((q) => isWithout(q) && (q.side === 'long') === m.move < 0)
        .map((q) => n.markets.get(q.market)?.base ?? q.market);
    const list = (l: string[]): string => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : (l[0] ?? ''));

    const guard = 'stop loss';
    put(
      p.words,
      [
        gone.length ? `${list(gone)} would be liquidated.` : '',
        i.unsure ? 'Liquidation can’t be ruled out.' : '',
        stops.length
          ? `${list(stops)} close${stops.length > 1 ? '' : 's'} at ${stops.length > 1 ? `their ${guard}es` : `its ${guard}`}.`
          : '',
        targets.length
          ? `${list(targets)} reach${targets.length > 1 ? '' : 'es'} ${targets.length > 1 ? 'their take profits' : 'its take profit'}.`
          : '',
        bare.length ? `${list(bare)} ha${bare.length > 1 ? 've' : 's'} no ${guard} and keep${bare.length > 1 ? '' : 's'} losing.` : '',
        !gone.length && !i.unsure && !stops.length && !targets.length && !bare.length ? `No ${guard} or take profit is hit.` : '',
      ]
        .filter(Boolean)
        .join(' '),
      bare.length || gone.length ? 'warn' : '',
    );
  } else {
    const said = aloneSays(e);
    put(p.words, said.words, said.warn ? 'warn' : '');
  }
  if (!e.headDirty && Date.now() - e.worthAt < 1000) return;
  e.headDirty = false;
  e.worthAt = Date.now();
  headPicture(e, p, t, W1, W2, H);
};
/** Whether the trades can be left alone, in words. What wasn't read is no "none" and no "every": then it says so instead. */
function aloneSays(e: Engine): { words: string; warn?: true } {
  const { positions, positionsRead, markets, all } = e.now,
    trades = [...positions.values()];
  if (!trades.length && !all) return { words: '' };
  if (positionsRead !== 'known')
    return { words: positionsRead === 'loading' ? 'Loading positions…' : 'Your trades can’t be read right now.' };
  if (!trades.length) return { words: noneOpen(alsoNow(e.plug.also?.read()), 'No trade is open.', 'No trade of your own is open.') };
  const guard = 'stop loss',
    unread = { words: `Your ${guard}es can’t be read right now.` },
    l = e.plug.leaving?.read();
  if (!l) return { words: '' };
  if (l.is === 'loading') return { words: `Reading your ${guard}es…` };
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
function headPicture(e: Engine, h: HeadParts, t: Then, W1: number, W2: number, H: number): void {
  const p = pen(h.canvas, W1 + W2, H),
    n = e.now,
    g = p.g,
    k = p.k;
  const pts = held(e.plug.worth(rangeOf(e.line.span), 'everything').read()) ?? [];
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
  g.font = `500 ${11 * k}px ${e.letters}`;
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
  for (const a of drawn ? e.added : []) {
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
  const c = held(e.plug.change(rangeOf(e.line.span), 'everything').read()),
    by = c && !c.misses ? toPixel(exactGain(c)) : null;
  if (drawn && seen.length > 2 && by !== null) {
    const s = `${spanOf(e.line.span).says}  `,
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
  if (countedOf(e.plug) !== 'all') {
    g.fillStyle = C.soft;
    g.fillText('Your trades aren’t counted yet', X(-REACH), cy - 11 * k);
    axis(e, h, t, W1, W2);
    return;
  }
  const all: [number, number][] = [];
  for (let j = -40; j <= 40; j++) {
    const mv = (j / 40) * REACH;
    all.push([mv, ifAll(e.plug, n, mv).change]);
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
    g.fillText(
      W2 < 300 ? 'If all prices move' : n.apart ? 'If every price moves, the open wallet makes' : 'If every price moves, you make',
      X(-REACH),
      29 * k,
    );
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
  axis(e, h, t, W1, W2);
}
function axis(e: Engine, h: HeadParts, t: Then, W1: number, W2: number): void {
  const k = devicePixelRatio,
    X = (mv: number): number => placeOf(mv, W1, W2) * k;
  const ax = pen(h.axis, W1 + W2, 22),
    q = ax.g;
  q.font = `500 ${11 * k}px ${e.letters}`;
  q.textBaseline = 'middle';
  q.fillStyle = C.soft;
  let end = 0;
  for (const x of t.grid) {
    const s = e.line.span === 'day' && new Date(x).getHours() ? timeWord(x) : dayWord(x),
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
