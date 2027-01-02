/** Under a short list there is room for its markets side by side: how far each went since a day ago, on one scale. */
import { memo, useMemo, type JSX, type MouseEvent } from 'react';
import type { Asset, PathPoint, Paths } from '../../plug/markets.ts';
import { Moved, hour, useSize } from '../columns/kit.tsx';
import { pct, tone } from '../columns/figure.ts';

const LEFT = 22,
  /** The figures of the scale stand before the lines begin. */ BEGIN = LEFT + 54,
  /** The names stand here, behind the end of their lines. */ RIGHT = 148,
  /** The highest line of the scale carries its figure above it, and that stands clear of the heading. */ HEAD = 46,
  FOOT = 24,
  /** So high is a name. */ TALL = 16,
  DAY = 86_400_000;
/** The least it needs under the lines of the list. */
export const LEAST = 190;

export interface Way {
  id: string;
  path: readonly PathPoint[];
}
export interface Lying {
  id: string;
  /** Its line, and the parts of it that nobody knows. */
  d: string;
  gap: string;
  /** Where it ends, and where its name stands. */
  end: number;
  say: number;
  last: number;
  dots: readonly { x: number; y: number }[];
}
/** `now`: the time at the end of the lines. */
export function layBeside(ways: readonly Way[], w: number, h: number, now: number) {
  const right = w - RIGHT,
    base = h - FOOT,
    all = ways.flatMap((x) => x.path.map((p) => p.v)),
    far = Math.max(0.0005, ...all) - Math.min(-0.0005, ...all),
    hi = Math.max(0.0005, ...all) + far * 0.05,
    lo = Math.min(-0.0005, ...all) - far * 0.05,
    X = (t: number): number => BEGIN + Math.min(1, Math.max(0, t)) * (right - BEGIN),
    Y = (v: number): number => HEAD + ((hi - v) / (hi - lo)) * (base - HEAD);
  const lines: Lying[] = ways
    .filter((x) => x.path.length > 1)
    .map(({ id, path }) => {
      const dots = path.map((p) => ({ x: X(p.t), y: Y(p.v) })),
        to = (i: number): string => `${dots[i]!.x.toFixed(1)} ${dots[i]!.y.toFixed(1)}`,
        last = path.at(-1)!.v;
      let d = `M${to(0)}`,
        gap = '';
      for (let i = 1; i < path.length; i++)
        if (path[i]!.gap) {
          gap += `M${to(i - 1)}L${to(i)}`;
          d += `M${to(i)}`;
        } else d += `L${to(i)}`;
      return { id, d, gap, end: Y(last), say: Y(last), last, dots };
    })
    .sort((a, b) => b.last - a.last);
  // Every name has a line of its own, as near to the end of its line as the others allow.
  for (let i = 1; i < lines.length; i++) lines[i]!.say = Math.max(lines[i]!.say, lines[i - 1]!.say + TALL);
  for (let i = lines.length - 1, under = base; i >= 0; i--, under -= TALL) lines[i]!.say = Math.min(lines[i]!.say, under);
  const step = [0.001, 0.0025, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5].find((s) => (hi - lo) / s <= 5) ?? 1,
    places = step >= 0.01 ? 0 : step === 0.0025 ? 2 : 1,
    levels: { v: number; y: number }[] = [];
  for (let n = Math.ceil(lo / step); n * step <= hi; n++) levels.push({ v: n * step, y: Y(n * step) });
  const hours: { at: number; x: number }[] = [],
    from = new Date(now - DAY);
  from.setMinutes(0, 0, 0);
  for (let at = from.getTime(); at < now; at += 3_600_000)
    if (new Date(at).getHours() % 6 === 0) {
      const x = X(1 - (now - at) / DAY);
      // "now" stands at the right end, and shortly after midnight "00:00" would lie on it.
      if (at > now - DAY && x > BEGIN + 14 && x < right - 36) hours.push({ at, x });
    }
  return { lines, levels, places, hours, base, right };
}

export const Beside = memo(function Beside({
  of,
  paths,
  on,
  over,
  hover,
  pick,
}: {
  of: readonly Asset[];
  paths: Paths;
  on: string | null;
  over: string | null;
  hover(id: string | null): void;
  pick(id: string): void;
}): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>(),
    laid = useMemo(() => {
      const ways = of.flatMap((a) => (paths[a.id]?.length ? [{ id: a.id, path: paths[a.id]! }] : []));
      return w > 320 && h > 120 && ways.length ? layBeside(ways, w, h, Date.now()) : null;
    }, [of, paths, w, h]);
  /** The line nearest to the hand, or the name it lies on. */
  const under = (e: MouseEvent<HTMLDivElement>): string | null => {
    if (!laid) return null;
    const r = e.currentTarget.getBoundingClientRect(),
      x = e.clientX - r.left,
      y = e.clientY - r.top;
    const far = (l: Lying): number => {
      if (x > laid.right) return Math.abs(l.say - y);
      return Math.abs(l.dots.reduce((a, b) => (Math.abs(b.x - x) < Math.abs(a.x - x) ? b : a)).y - y);
    };
    const near = laid.lines.map((l) => ({ id: l.id, far: far(l) })).sort((a, b) => a.far - b.far)[0];
    return near && near.far < 26 ? near.id : null;
  };
  const lead = laid?.lines.some((l) => l.id === over) ? over : on;
  return (
    <div
      className={`beside${over ? ' held' : ''}`}
      ref={box}
      onPointerMove={(e) => hover(under(e))}
      onPointerLeave={() => hover(null)}
      onClick={(e) => {
        const id = under(e);
        if (id) pick(id);
      }}
    >
      {laid ? (
        <>
          <h2>{laid.lines.length > 1 ? 'The last 24 hours, side by side' : 'Its last 24 hours'}</h2>
          {/* The list above says the same to whoever hears the page. */}
          <div aria-hidden>
            {laid.levels.map((l) => (
              <span key={l.v} className={`level${Math.abs(l.v) < 1e-9 ? ' none' : ''}`} style={{ top: l.y, width: laid.right - LEFT }}>
                <b>{Math.abs(l.v) < 1e-9 ? 'a day ago' : pct(String(l.v), laid.places)}</b>
              </span>
            ))}
            {laid.hours.map((x) => (
              <em key={x.at} style={{ left: x.x }}>
                {hour(x.at)}
              </em>
            ))}
            <em style={{ left: laid.right }}>now</em>
            <svg viewBox={`0 0 ${w} ${h}`}>
              {[...laid.lines]
                .sort((a, b) => Number(a.id === lead) - Number(b.id === lead))
                .map((l) => (
                  <g key={l.id} className={`${tone(String(l.last), 4)}${l.id === lead ? ' lead' : ''}`}>
                    <path d={l.d} />
                    {l.gap ? <path className="gap" d={l.gap} /> : null}
                    <circle cx={laid.right} cy={l.end} r={l.id === lead ? 3 : 2.25} />
                    <path className="to" d={`M${laid.right + 5} ${l.end}L${laid.right + 13} ${l.say}`} />
                  </g>
                ))}
            </svg>
            {laid.lines.map((l) => {
              const a = of.find((x) => x.id === l.id)!;
              return (
                <p key={l.id} className={l.id === lead ? 'lead' : ''} style={{ left: laid.right + 17, top: l.say }}>
                  <span>{a.name ?? a.symbol}</span>
                  <Moved id={a.main} />
                </p>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
});
