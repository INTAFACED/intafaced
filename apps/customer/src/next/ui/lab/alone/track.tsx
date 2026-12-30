/**
 * The idea at work, laid over its own test: after as many trades, where nine of ten such stretches of the test end, its usual pace, and what this one
 * really did. It stands there from the first day, so that falling behind is seen as soon as being ahead. Numbers are plain because they are only drawn.
 */
import { useMemo, type JSX } from 'react';
import { add, toPixel } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import { useSize } from '../../columns/kit.tsx';
import { countOf, pct } from '../words.ts';
import { laneOf } from './words.ts';

const FIRST = 10;
/** Steps a person counts in: 1, 2, 5, 10. */
function stepOf(span: number, most: number): number {
  const raw = span / Math.max(1, most),
    ten = 10 ** Math.floor(Math.log10(raw || 1));
  return ([1, 2, 5, 10].find((x) => x * ten >= raw) ?? 10) * ten;
}
export function Track({ run, test, phone = false }: { run: readonly Dec[]; test: readonly Dec[]; phone?: boolean }): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>('before paint'),
    n = run.length,
    // The page draws again with every second's price, and these draws are the same every time.
    drawn = test.join(' '),
    lane = useMemo(() => laneOf(drawn ? drawn.split(' ') : [], Math.max(FIRST, n + 5)), [drawn, n]),
    most = Math.max(lane.at(-1)!.n, n, 1),
    mine: number[] = [0];
  let at: Dec = '0';
  for (const one of run) mine.push(toPixel((at = add(at, one))));
  const all = [...lane.flatMap((one) => [toPixel(one.low), toPixel(one.high)]), ...mine],
    [lo, hi] = [Math.min(...all), Math.max(...all)],
    pad = (hi - lo || 1) * 0.08,
    right = phone ? 78 : 112,
    [left, top, foot] = [44, 8, 22],
    x = (i: number): number => left + (i / most) * Math.max(1, w - left - right),
    y = (v: number): number => top + ((hi + pad - v) / (hi - lo + 2 * pad || 1)) * Math.max(1, h - top - foot),
    path = (of: readonly number[]): string => of.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(''),
    end = lane.at(-1)!,
    low = lane.map((one) => toPixel(one.low)),
    high = lane.map((one) => toPixel(one.high)),
    usual = lane.map((one) => toPixel(one.usual)),
    up = stepOf(hi - lo + 2 * pad, phone ? 4 : 5),
    lines: number[] = [],
    counts = most <= 10 ? (phone ? 5 : 1) : stepOf(most, phone ? 4 : 10);
  for (let v = Math.ceil((lo - pad) / up) * up; v <= hi + pad; v += up) lines.push(Math.abs(v) < up / 100 ? 0 : v);
  const says = [
    { key: 'high', v: high.at(-1)!, words: `${phone ? 'good' : 'a good run'} ${pct(end.high, 0)}` },
    { key: 'usual', v: usual.at(-1)!, words: `usual ${pct(end.usual, 0)}` },
    { key: 'low', v: low.at(-1)!, words: `${phone ? 'bad' : 'a bad run'} ${pct(end.low, 0)}` },
  ].map((one) => ({ ...one, y: y(one.v) }));
  // The three names stand at the end of their lines and never on each other.
  for (let i = 1; i < says.length; i++) says[i]!.y = Math.max(says[i]!.y, says[i - 1]!.y + 14);
  const told = `After ${countOf(n, 'trade')} it stands at ${pct(at, 1)}. Trades like those of its test stand between ${pct(end.low, 1)} and ${pct(end.high, 1)} after ${countOf(end.n, 'trade')}, 9 times out of 10, and usually at ${pct(end.usual, 1)}.`;
  return (
    <div className="alone-track" ref={box}>
      {w > 0 && h > 0 ? (
        <svg width={w} height={h} role="img" aria-label={told}>
          {lines.map((v) => (
            <g key={v}>
              <line x1={left} x2={w - right} y1={y(v)} y2={y(v)} className={v === 0 ? 'zero' : 'rule'} />
              <text x={left - 8} y={y(v) + 4} textAnchor="end">
                {v === 0 ? '0%' : `${v < 0 ? '−' : ''}${Math.abs(v) < 1 ? Math.abs(v).toFixed(1) : Math.round(Math.abs(v) * 10) / 10}%`}
              </text>
            </g>
          ))}
          {Array.from({ length: most + 1 }, (_, i) => i)
            .filter((i) => i > 0 && i % counts === 0)
            .map((i) => (
              <text key={i} x={x(i)} y={h - 5} textAnchor="middle">
                {i === counts ? countOf(i, 'trade') : i}
              </text>
            ))}
          {lane.length > 1 ? (
            <>
              <path
                className="lane"
                d={`${path(high)}${[...low]
                  .map((v, i) => [v, i] as const)
                  .reverse()
                  .map(([v, i]) => `L${x(i).toFixed(1)} ${y(v).toFixed(1)}`)
                  .join('')}Z`}
              />
              <path className="edge" d={path(high)} />
              <path className="edge" d={path(low)} />
              <path className="usual" d={path(usual)} />
              {says.map((one) => (
                <text key={one.key} x={x(end.n) + 8} y={one.y + 4}>
                  {one.words}
                </text>
              ))}
            </>
          ) : null}
          <path className="mine" d={path(mine)} />
          {mine.map((v, i) => (
            <circle key={i} cx={x(i)} cy={y(v)} r={i === mine.length - 1 ? 4 : 2} className={i === mine.length - 1 ? 'now' : 'mine'} />
          ))}
        </svg>
      ) : null}
    </div>
  );
}
