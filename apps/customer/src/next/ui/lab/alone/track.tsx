/**
 * The idea at work, laid over its own test: after as many trades, where nine of ten runs end as far as that test can tell, its pace, and what this one
 * really did, all in dollars. It stands there from the first day, so that falling behind is seen as soon as being ahead. Numbers are plain because they are only drawn.
 */
import { nearest } from '../../../base/cents.ts';
import { useMemo, type JSX } from 'react';
import { add, div, mul, sub, toPixel } from '../../../base/dec.ts';
import type { Dec } from '../../../plug.ts';
import type { AloneAsk } from '../../../plug/alone.ts';
import { useSize } from '../../columns/kit.tsx';
import { countOf, dollars } from '../words.ts';
import { laneOf, noLane, type Again } from './words.ts';

const FIRST = 10;
/** Steps a person counts in: 1, 2, 5, 10. */
function stepOf(span: number, most: number): number {
  const raw = span / Math.max(1, most),
    ten = 10 ** Math.floor(Math.log10(raw || 1));
  return ([1, 2, 5, 10].find((x) => x * ten >= raw) ?? 10) * ten;
}
/** Dollars beside a line: whole ones say enough only when they are large. */
const beside = (of: Dec): string => dollars(of, true);

/** Its own test with the limits they typed: bright until a limit ends it, pale for what it never got to. */
export function Replay({ again, ask }: { again: Again; ask: Pick<AloneAsk, 'limits'> }): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>('before paint'),
    { stood, stopped } = again,
    at = useMemo(() => stood.map((one) => toPixel(one)), [stood]),
    n = Math.max(1, at.length - 1),
    end = stopped?.n ?? n,
    most = -toPixel(ask.limits.total),
    // A limit it never came near is named at the edge, so that the line itself stays readable.
    [low, high] = [Math.min(...at), Math.max(...at)],
    near = low < most * 0.35,
    [lo, hi] = [near ? Math.min(low, most) : low, high],
    span = hi - lo || 1,
    [left, right, top, foot] = [2, 92, 8, 8],
    x = (i: number): number => left + (i / n) * Math.max(1, w - left - right),
    y = (v: number): number => top + ((hi - v) / span) * Math.max(1, h - top - foot),
    path = (from: number, to: number): string =>
      at
        .slice(from, to + 1)
        .map((v, i) => `${i ? 'L' : 'M'}${x(from + i).toFixed(1)} ${y(v).toFixed(1)}`)
        .join('');
  return (
    <div className="alone-track replay" ref={box}>
      {w > 0 && h > 0 ? (
        <svg width={w} height={h} aria-hidden>
          <line x1={left} x2={w - right} y1={y(0)} y2={y(0)} className="zero" />
          <text x={w - right + 8} y={y(0) + 4}>
            even
          </text>
          {near ? (
            <>
              <line x1={left} x2={w - right} y1={y(most)} y2={y(most)} className="most" />
              <text x={w - right + 8} y={Math.max(y(most) + 4, y(0) + 18)}>
                stops {dollars(sub('0', ask.limits.total))}
              </text>
            </>
          ) : null}
          {stopped ? <path className="gone" d={path(end, n)} /> : null}
          <path className="mine" d={path(0, end)} />
          <circle cx={x(end)} cy={y(at[end]!)} r={4} className={stopped ? 'ended' : 'now'} />
        </svg>
      ) : null}
    </div>
  );
}
/** `run`: what each closed trade made, in dollars. `test`: what each of its test made, in percent of the `each` that a trade is worth. */
export function Track({
  run,
  test,
  each,
  phone = false,
}: {
  run: readonly Dec[];
  test: readonly Dec[];
  each: Dec;
  phone?: boolean;
}): JSX.Element {
  const [box, { w, h }] = useSize<HTMLDivElement>('before paint'),
    n = run.length,
    // The page draws again with every second's price, and these draws are the same every time.
    drawn = test.join(' '),
    lane = useMemo(() => {
      const its = drawn ? drawn.split(' ') : [],
        worth = (of: Dec): Dec => nearest(div(mul(of, each, 'half-up'), '100', 'half-up'));
      // No further than its test went: after that nobody has seen anything.
      return laneOf(noLane(its) ? [] : its, Math.min(its.length, Math.max(FIRST, n + 5))).map((one) => ({
        n: one.n,
        low: worth(one.low),
        high: worth(one.high),
        usual: worth(one.usual),
      }));
    }, [drawn, n, each]),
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
    { key: 'high', v: high.at(-1)!, words: `${phone ? 'good' : 'a good run'} ${beside(end.high)}` },
    { key: 'usual', v: usual.at(-1)!, words: `${phone ? 'pace' : 'its pace'} ${beside(end.usual)}` },
    { key: 'low', v: low.at(-1)!, words: `${phone ? 'bad' : 'a bad run'} ${beside(end.low)}` },
  ].map((one) => ({ ...one, y: y(one.v) }));
  // The three names stand at the end of their lines and never on each other.
  for (let i = 1; i < says.length; i++) says[i]!.y = Math.max(says[i]!.y, says[i - 1]!.y + 14);
  const lanes =
      lane.length > 1
        ? ` Judged by the ${countOf(test.length, 'trade')} of its test, 9 of 10 runs stand between ${dollars(end.low, true)} and ${dollars(end.high, true)} after ${countOf(end.n, 'trade')}.`
        : '',
    told = `After ${countOf(n, 'trade')} it stands at ${dollars(at, true)}.${lanes}`;
  return (
    <div className="alone-track" ref={box}>
      {w > 0 && h > 0 ? (
        <svg width={w} height={h} role="img" aria-label={told}>
          {lines.map((v) => (
            <g key={v}>
              <line x1={left} x2={w - right} y1={y(v)} y2={y(v)} className={v === 0 ? 'zero' : 'rule'} />
              <text x={left - 8} y={y(v) + 4} textAnchor="end">
                {`${v < 0 ? '−' : ''}$${v !== 0 && Math.abs(v) < 1 ? Math.abs(v).toFixed(2) : Math.round(Math.abs(v) * 10) / 10}`}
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
