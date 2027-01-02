/** The whole market as one picture. Every market is a small drop: the further to the side, the further it went today; the higher, the more unusual that is for it. */
import { memo, useMemo, useState, type JSX } from 'react';
import { spanWords } from '../../base/day.ts';
import { NyMark } from '../../base/day-words.tsx';
import type { Time } from '../../plug.ts';
import type { Asset, PathPoint, Paths } from '../../plug/markets.ts';
import { useKept } from '../columns/kept.ts';
import { Face, Moved, Price, useSize } from '../columns/kit.tsx';
import { pct } from '../columns/figure.ts';
import { SmallOf } from './small.tsx';
import { brief } from './stage.tsx';

export interface Dot {
  a: Asset;
  /** The move every list shows, and the close it counts from. Null: 24 hours. */
  day: number;
  closed: Time | null;
  /** In 24 hours for all, so that they can be counted together. */
  day24: number;
  times: number;
  volume: number;
  usual: string | null;
  mine: boolean;
  in: boolean;
}
interface Laid {
  d: Dot;
  x: number;
  y: number;
  r: number;
  say: { x: number; y: number; end: boolean } | null;
}
const FOOT = 22,
  HEAD = 12,
  SIDE = 18,
  NEAR = 0.012;
/** The words of a level stand on its line, in this much room at its start. */
const WORDS = { from: 14, to: 104, over: 17, under: 1 } as const;
const name = (a: Asset): string => (a.name && a.name.length < 12 ? a.name : a.symbol);

/** What of a market says where its drop lies. `placed` compares exactly these, so `pack` can read nothing else. */
type Place = Pick<Dot, 'day' | 'times' | 'volume'> & { id: string };
const placeOf = (d: Dot): Place => ({ id: d.a.id, day: d.day, times: d.times, volume: d.volume });
const placed = (dots: readonly Dot[], w: number, h: number): unknown[] => [w, h, ...dots.flatMap((d) => Object.values(placeOf(d)))];

/** Where each drop lies: at its true place, moved aside only as far as its neighbours need. `i`: which of `dots` it is. */
function pack(dots: readonly Place[], w: number, h: number) {
  const cx = w / 2,
    half = cx - SIDE - 16,
    base = h - FOOT,
    far = Math.max(0.08, ...dots.map((d) => Math.abs(d.day) * 1.06)),
    top = Math.max(3.2, ...dots.map((d) => d.times * 1.05)),
    most = Math.max(1, ...dots.map((d) => d.volume)),
    big = Math.min(1.25, Math.max(0.86, Math.sqrt(w * h) / 560));
  const X = (v: number): number => cx + Math.sign(v) * half * (Math.log1p(Math.abs(v) / NEAR) / Math.log1p(far / NEAR)),
    Y = (t: number): number => base - (base - HEAD - 14) * (Math.log1p(t * 1.5) / Math.log1p(top * 1.5));
  const marks = [1, 2, 4, 8].filter((t) => t < top * 0.94).map((t) => ({ t, y: Y(t) }));
  /** The lines a drop lies between. Its middle never crosses either, whatever pushes it. */
  const between = (times: number) => ({
    over: marks.find((m) => m.t > times)?.y ?? -Infinity,
    under: marks.findLast((m) => m.t <= times)?.y ?? Infinity,
  });
  const all = dots
    .map((d, i) => ({ d, i }))
    .sort(({ d: a }, { d: b }) => b.volume - a.volume || (a.id < b.id ? -1 : 1))
    .map(({ d, i }) => {
      const r = (4 + 17 * (d.volume / most) ** 0.38) * big;
      return { i, r, tx: X(d.day), ty: Math.min(base - r - 1, Y(d.times)), x: 0, y: 0, ...between(d.times) };
    });
  for (const p of all) {
    p.x = p.tx;
    p.y = p.ty;
  }
  for (let n = 0; n < 130; n++) {
    let hadOverlap = false;
    for (let i = 0; i < all.length; i++)
      for (let j = i + 1; j < all.length; j++) {
        const p = all[i]!,
          q = all[j]!,
          dx = q.x - p.x || (i % 2 ? 0.01 : -0.01),
          dy = q.y - p.y || 0.01,
          need = p.r + q.r + 1.6,
          near = dx * dx + dy * dy;
        if (near >= need * need) continue;
        hadOverlap = true;
        const len = Math.sqrt(near) || 0.01,
          k = (need - len) / len / 2,
          heavy = q.r / (p.r + q.r);
        p.x -= dx * k * heavy * 2;
        p.y -= dy * k * heavy * 2;
        q.x += dx * k * (1 - heavy) * 2;
        q.y += dy * k * (1 - heavy) * 2;
      }
    const pull = n < 110 ? 0.05 : 0;
    let clamped = false;
    for (const p of all) {
      const ox = p.x,
        oy = p.y;
      p.x += (p.tx - p.x) * pull;
      p.y = Math.max(HEAD + p.r, Math.min(base - p.r - 1, p.y + (p.ty - p.y) * pull));
      p.x = Math.max(SIDE + p.r, Math.min(w - SIDE - p.r, p.x));
      const high = p.over + WORDS.under + 1 + p.r,
        low = p.under - WORDS.over - 1 - p.r;
      // Beside the words it keeps clear of them, where the room between its two lines is enough for that.
      if (p.x - p.r < WORDS.to + 4 && high <= low) p.y = Math.max(high, Math.min(low, p.y));
      p.y = Math.max(p.over + 1, Math.min(p.under - 1, p.y));
      if (p.x !== ox || p.y !== oy) clamped = true;
    }
    if (pull === 0 && !hadOverlap && !clamped) break;
  }
  const covered = (y: number, from: number, to: number): boolean =>
    all.some((p) => p.x + p.r > from && p.x - p.r < to && p.y + p.r > y - WORDS.over && p.y - p.r < y + WORDS.under);
  /** Where a drop still lies on the words, they stand at the other end of their line if that is free. */
  const levels = marks.map((m) => ({
      ...m,
      end: covered(m.y, WORDS.from, WORDS.to) && !covered(m.y, w - WORDS.to, w - WORDS.from),
    })),
    ticks = [0.01, 0.03, 0.1, 0.3].filter((v) => v < far * 0.97),
    sides = ticks.flatMap((v) => [
      { v: -v, x: X(-v) },
      { v, x: X(v) },
    ]);
  return { all, base, cx, levels, sides };
}

/** Places labels for the most unusual and selected drops of the shown group without re-running circle packing. */
function label(packed: ReturnType<typeof pack>, dots: readonly Dot[], w: number, on: string | null) {
  const { all, base, cx, levels, sides } = packed,
    boxes: [number, number, number, number][] = levels.map((l) => [
      l.end ? w - WORDS.to : WORDS.from,
      l.y - WORDS.over,
      l.end ? w - WORDS.from : WORDS.to,
      l.y + WORDS.under,
    ]),
    out: Laid[] = all.map((p) => ({ d: dots[p.i]!, x: p.x, y: p.y, r: p.r, say: null }));
  const free = (b: [number, number, number, number], own: Laid): boolean =>
    b[0] > 4 &&
    b[2] < w - 4 &&
    b[1] > 2 &&
    b[3] < base - 2 &&
    !boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) &&
    !out.some(
      (o) =>
        o !== own &&
        Math.max(b[0], Math.min(o.x, b[2])) - o.x < o.r &&
        o.x - Math.max(b[0], Math.min(o.x, b[2])) < o.r &&
        Math.hypot(Math.max(b[0], Math.min(o.x, b[2])) - o.x, Math.max(b[1], Math.min(o.y, b[3])) - o.y) < o.r + 1,
    );
  const score = (l: Laid): number =>
    (l.d.a.id === on ? 1e3 : 0) + (l.d.in ? 0 : -1e6) + l.d.times * (l.r > 6 ? 1.3 : 0.9) + (l.d.mine ? 1.2 : 0) + l.r / 12;
  for (const l of [...out].sort((a, b) => score(b) - score(a)).slice(0, 34)) {
    if (!l.d.in) break;
    const wide = (name(l.d.a).length + (l.d.closed === null ? 7 : 10)) * 6.15,
      r = l.r + (l.d.a.id === on || l.d.mine ? 8 : 5),
      spots: [[number, number, number, number], { x: number; y: number; end: boolean }][] = [
        [[l.x + r, l.y - 7, l.x + r + wide, l.y + 7], { x: l.x + r, y: l.y, end: false }],
        [[l.x - r - wide, l.y - 7, l.x - r, l.y + 7], { x: l.x - r, y: l.y, end: true }],
      ];
    if (l.x < cx) spots.reverse();
    const s = spots.find(([b]) => free(b, l));
    if (s) {
      l.say = s[1];
      boxes.push(s[0]);
    }
  }
  return { drops: out, base, cx, sides, levels };
}

export const Field = memo(function Field({
  dots,
  on,
  over,
  hover,
  pick,
  paths,
}: {
  dots: readonly Dot[];
  on: string | null;
  over: string | null;
  hover(id: string | null): void;
  pick(id: string): void;
  paths: Paths | null;
}): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>(),
    // Another group, a new holding or a beat of the same figures makes new `dots` and moves none of them.
    packed = useKept(placed(dots, w, h), () => (w > 60 && h > 60 && dots.length ? pack(dots.map(placeOf), w, h) : null)),
    all = useMemo(() => (packed ? label(packed, dots, w, on) : null), [packed, dots, w, on]),
    seen = all?.drops.find((l) => l.d.a.id === over),
    [mine, touch] = useState(false);
  return (
    <div
      className="field-of"
      ref={box}
      onPointerLeave={() => {
        touch(false);
        hover(null);
      }}
      onPointerMove={() => {
        if (!mine) touch(true);
      }}
    >
      {all ? (
        <>
          <div className="f-lines" aria-hidden>
            {all.levels.map((l) => (
              <span key={l.t} className={`${l.t === 1 ? 'one' : ''}${l.end ? ' end' : ''}`} style={{ top: l.y }}>
                <b>{l.t === 1 ? 'a usual day' : `${l.t} times as far`}</b>
              </span>
            ))}
            <i style={{ left: all.cx, bottom: FOOT }} />
            <i className="ground" style={{ top: all.base }} />
            {/* In a narrow field the nearest of them would lie on the words in the middle. */}
            {all.sides
              .filter((s) => Math.abs(s.x - all.cx) >= 46)
              .map((s) => (
                <em key={s.v} style={{ left: s.x }}>
                  {s.v < 0 ? '−' : '+'}
                  {Math.abs(Math.round(s.v * 100))}%
                </em>
              ))}
            <em style={{ left: all.cx }}>no change</em>
          </div>
          {all.drops.map(({ d, x, y, r }) => (
            <button
              key={d.a.id}
              type="button"
              tabIndex={-1}
              aria-label={`${d.a.name ?? d.a.symbol} ${pct(String(d.day))} ${spanWords(d.closed)}`}
              className={`drop${d.times < 1 ? '' : d.day < 0 ? ' down' : ' up'}${d.times >= 2 ? ' much' : ''}${d.mine ? ' mine' : ''}${d.a.id === on ? ' on' : ''}${d.a.id === over ? ' over' : ''}${d.in ? '' : ' out'}`}
              style={{ width: r * 2, height: r * 2, transform: `translate(${(x - r).toFixed(1)}px,${(y - r).toFixed(1)}px)` }}
              onPointerEnter={() => hover(d.a.id)}
              onClick={() => pick(d.a.id)}
            >
              {r > 7.4 ? <Face of={d.a.symbol} share={d.a.group === 'stock'} /> : null}
            </button>
          ))}
          {all.drops.map((l) =>
            l.say ? (
              <span
                key={l.d.a.id}
                className={`f-name${l.d.times >= 2 ? ' much' : ''}${over && l.d.a.id !== over ? ' dimmed' : ''}`}
                style={{
                  transform: `translate(${l.say.x.toFixed(1)}px,${(l.say.y - 8).toFixed(1)}px)${l.say.end ? ' translateX(-100%)' : ''}`,
                }}
              >
                {name(l.d.a)}
                <b className={l.d.day < 0 ? 'down' : 'up'}>{pct(String(l.d.day), 1)}</b>
                <NyMark closed={l.d.closed} />
              </span>
            ) : null,
          )}
          {seen && mine ? <Card l={seen} w={w} h={h} path={paths?.[seen.d.a.id]} /> : null}
        </>
      ) : null}
    </div>
  );
});
const CARD = { w: 226, h: 146 } as const;
/** What the hand lies on: its day as a line, and how that compares. */
function Card({ l, w, h, path }: { l: Laid; w: number; h: number; path: readonly PathPoint[] | undefined }): JSX.Element {
  const { a, day, times, volume, usual } = l.d,
    after = l.x + l.r + 12,
    before = l.x - l.r - 12 - CARD.w,
    /** In a narrow field neither side has room for it: then it stands over or under what the hand lies on. */
    beside = after + CARD.w <= w ? after : before >= 0 ? before : null,
    left = beside ?? Math.max(4, Math.min(w - CARD.w - 4, l.x - CARD.w / 2)),
    at = beside !== null ? l.y - 62 : l.y - l.r - 10 - CARD.h >= 4 ? l.y - l.r - 10 - CARD.h : l.y + l.r + 10,
    top = Math.max(4, Math.min(h - CARD.h, at));
  return (
    <div className="f-card" style={{ transform: `translate(${left.toFixed(0)}px,${top.toFixed(0)}px)` }}>
      <p>
        <Face of={a.symbol} share={a.group === 'stock'} />
        <b>{a.name ?? a.symbol}</b>
        <Moved id={a.main} />
      </p>
      <SmallOf id={a.main} path={path} kind="tile" tone={day < 0 ? 'down' : 'up'} />
      <p>
        <b>
          <Price id={a.main} />
        </b>
        <span data-open>${brief(String(volume))} traded</span>
      </p>
      <p className="f-tells">
        {times >= 1.05 ? `${times.toFixed(1)} times as far as on a usual day` : 'No further than on a usual day'}
        {usual ? `, ±${pct(usual, 1, false)}` : ''}
      </p>
    </div>
  );
}
