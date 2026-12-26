/** What the account was worth with the decision and without it, from the first minute to the one the desk stands at. The scale knows no more than whoever looks. */
import { memo } from 'react';
import { toPixel } from '../../../base/dec';
import type { ReplayFutureOutcome, ReplayScenarioPublic } from '../../../plug/replay';

const W = 400,
  H = 100,
  AIR = 5;
export const Race = memo(function Race({
  of: s,
  mine,
  other,
  at,
}: {
  of: ReplayScenarioPublic;
  mine: ReplayFutureOutcome;
  other: ReplayFutureOutcome;
  at: number;
}) {
  const start = toPixel(s.startEquity),
    seen = (one: ReplayFutureOutcome) => one.frames.slice(0, at + 1).map((f) => ({ t: f.atMs, v: toPixel(f.equity) })),
    a = seen(mine),
    b = seen(other),
    all = [start, ...a.map((p) => p.v), ...b.map((p) => p.v)],
    top = Math.max(...all),
    // The first cents of a move don't fill the whole box, and at the end it does.
    low = Math.min(...all, top - start * 0.01),
    x = (t: number): number => ((t - s.startMs) / (s.endMs - s.startMs)) * W,
    y = (v: number): number => AIR + ((top - v) / (top - low)) * (H - AIR * 2),
    line = (all: typeof a): string => all.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join('');
  // What lies between the two is what the decision was worth.
  const between = `${line(a)}${line([...b].reverse()).replace('M', 'L')}Z`;
  return (
    <svg className="race" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden>
      <line x1={0} x2={W} y1={y(start)} y2={y(start)} />
      <path className="between" d={between} />
      <path className="other" d={line(b)} />
      <path className="mine" d={line(a)} />
    </svg>
  );
});
