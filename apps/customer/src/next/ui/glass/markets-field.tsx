/** The whole market as one picture. Every market is a small drop: the further to the side, the further it went today; the higher, the more unusual that is for it. */
import { memo, useMemo, useState, type JSX } from 'react';
import type { Asset, PathPoint, Paths } from '../../plug/markets.ts';
import { Face, Moved, Price, pct, useSize } from '../columns/kit.tsx';
import { SmallOf } from './small.tsx';
import { brief } from './stage.tsx';

export interface Dot {
  a: Asset;
  day: number;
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
const name = (a: Asset): string => (a.name && a.name.length < 12 ? a.name : a.symbol);

/** Where each drop lies: at its true place, moved aside only as far as its neighbours need. Independent of `on` so selecting a coin never re-runs physics. */
function pack(dots: readonly Dot[], w: number, h: number) {
  const cx = w / 2,
    half = cx - SIDE - 16,
    base = h - FOOT,
    far = Math.max(0.08, ...dots.map((d) => Math.abs(d.day) * 1.06)),
    top = Math.max(3.2, ...dots.map((d) => d.times * 1.05)),
    most = Math.max(1, ...dots.map((d) => d.volume)),
    big = Math.min(1.25, Math.max(0.86, Math.sqrt(w * h) / 560));
  const X = (v: number): number => cx + Math.sign(v) * half * (Math.log1p(Math.abs(v) / NEAR) / Math.log1p(far / NEAR)),
    Y = (t: number): number => base - (base - HEAD - 14) * (Math.log1p(t * 1.5) / Math.log1p(top * 1.5));
  const all = [...dots]
    .sort((a, b) => b.volume - a.volume || (a.a.id < b.a.id ? -1 : 1))
    .map((d) => {
      const r = (4 + 17 * (d.volume / most) ** 0.38) * big;
      return { d, r, tx: X(d.day), ty: Math.min(base - r - 1, Y(d.times)), x: 0, y: 0 };
    });
  let maxR = 4;
  for (const p of all) {
    p.x = p.tx;
    p.y = p.ty;
    if (p.r > maxR) maxR = p.r;
  }
  const marks = [1, 2, 4, 8].filter((t) => t < top * 0.94).map(Y);
  const cell = Math.max(16, maxR * 2 + 2);
  const cols = Math.max(1, Math.ceil(w / cell) + 1);
  const grid = new Map<number, number[]>();
  for (let n = 0; n < 130; n++) {
    grid.clear();
    for (let i = 0; i < all.length; i++) {
      const p = all[i]!;
      const cx0 = Math.floor(p.x / cell);
      const cy0 = Math.floor(p.y / cell);
      const key = cy0 * cols + cx0;
      const bucket = grid.get(key);
      if (bucket) bucket.push(i);
      else grid.set(key, [i]);
    }
    let maxMove = 0;
    for (let i = 0; i < all.length; i++) {
      const p = all[i]!;
      const cx0 = Math.floor(p.x / cell);
      const cy0 = Math.floor(p.y / cell);
      for (let dyCell = -1; dyCell <= 1; dyCell++) {
        const rowBase = (cy0 + dyCell) * cols;
        for (let dxCell = -1; dxCell <= 1; dxCell++) {
          const bucket = grid.get(rowBase + cx0 + dxCell);
          if (!bucket) continue;
          for (let b = 0; b < bucket.length; b++) {
            const j = bucket[b]!;
            if (j <= i) continue;
            const q = all[j]!,
              dx = q.x - p.x || (i % 2 ? 0.01 : -0.01),
              dy = q.y - p.y || 0.01,
              need = p.r + q.r + 1.6,
              near = dx * dx + dy * dy;
            if (near >= need * need) continue;
            const len = Math.sqrt(near) || 0.01,
              k = (need - len) / len / 2,
              heavy = q.r / (p.r + q.r),
              mx = dx * k * 2,
              my = dy * k * 2;
            p.x -= mx * heavy;
            p.y -= my * heavy;
            q.x += mx * (1 - heavy);
            q.y += my * (1 - heavy);
            const disp = Math.abs(mx) + Math.abs(my);
            if (disp > maxMove) maxMove = disp;
          }
        }
      }
    }
    const pull = n < 110 ? 0.05 : 0;
    for (const p of all) {
      const ox = p.x,
        oy = p.y;
      p.x += (p.tx - p.x) * pull;
      p.y = Math.max(HEAD + p.r, Math.min(base - p.r - 1, p.y + (p.ty - p.y) * pull));
      p.x = Math.max(SIDE + p.r, Math.min(w - SIDE - p.r, p.x));
      const l = p.x < 108 + p.r ? marks.find((v) => p.y + p.r > v - 17 && p.y - p.r < v + 1) : undefined;
      if (l !== undefined) p.y = l + 2 + p.r;
      const disp = Math.abs(p.x - ox) + Math.abs(p.y - oy);
      if (disp > maxMove) maxMove = disp;
    }
    if (maxMove < 0.02) break;
  }
  const levels = [1, 2, 4, 8].filter((t) => t < top * 0.94).map((t) => ({ t, y: Y(t) })),
    ticks = [0.01, 0.03, 0.1, 0.3].filter((v) => v < far * 0.97),
    sides = ticks.flatMap((v) => [
      { v: -v, x: X(-v) },
      { v, x: X(v) },
    ]);
  return { all, base, cx, levels, sides };
}

/** Places labels for the most unusual and selected drops without re-running circle packing. */
function label(packed: ReturnType<typeof pack>, w: number, on: string | null) {
  const { all, base, cx, levels, sides } = packed,
    boxes: [number, number, number, number][] = levels.map((l) => [14, l.y - 17, 104, l.y + 1]),
    out: Laid[] = all.map((p) => ({ d: p.d, x: p.x, y: p.y, r: p.r, say: null }));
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
    const wide = (name(l.d.a).length + 7) * 6.15,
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
    packed = useMemo(() => (w > 60 && h > 60 && dots.length ? pack(dots, w, h) : null), [dots, w, h]),
    all = useMemo(() => (packed ? label(packed, w, on) : null), [packed, w, on]),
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
              <span key={l.t} className={l.t === 1 ? 'one' : ''} style={{ top: l.y }}>
                <b>{l.t === 1 ? 'a usual day' : `${l.t} times as far`}</b>
              </span>
            ))}
            <i style={{ left: all.cx, bottom: FOOT }} />
            <i className="ground" style={{ top: all.base }} />
            {all.sides.map((s) => (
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
              aria-label={`${d.a.name ?? d.a.symbol} ${pct(String(d.day))}`}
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
              </span>
            ) : null,
          )}
          {seen && mine ? <Card l={seen} w={w} h={h} path={paths?.[seen.d.a.id]} /> : null}
        </>
      ) : null}
    </div>
  );
});
/** What the hand lies on: its day as a line, and how that compares. */
function Card({ l, w, h, path }: { l: Laid; w: number; h: number; path: readonly PathPoint[] | undefined }): JSX.Element {
  const { a, day, times, volume, usual } = l.d,
    left = l.x + l.r + 12 + 226 > w ? l.x - l.r - 12 - 226 : l.x + l.r + 12,
    top = Math.max(4, Math.min(h - 146, l.y - 62));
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
