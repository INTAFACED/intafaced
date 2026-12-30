/**
 * The way from what the trader made to what you would have had: everything that comes off it stands between the two, with its amount. On the desktop it
 * goes from left to right, on the phone from top to bottom. The heights are only drawn; every figure in letters is an exact amount.
 */
import type { CSSProperties, JSX } from 'react';
import { toPixel } from '../../base/dec.ts';
import { reach, type WayRow } from './words.ts';

export function Way({ rows, label, waits = false }: { rows: readonly WayRow[]; label: string; waits?: boolean }): JSX.Element {
  const { least, most } = reach(rows),
    lo = toPixel(least),
    span = toPixel(most) - lo || 1,
    part = (v: string): number => (toPixel(v) - lo) / span,
    /** `--a` to `--b`: its lower and upper end as parts of the picture. */ ends = (a: string, b: string): CSSProperties => {
      const [x, y] = [part(a), part(b)].sort((p, q) => p - q) as [number, number];
      return { '--a': x, '--b': y } as CSSProperties;
    };
  return (
    <ol className={`fo-way${waits ? ' waits' : ''}`} aria-label={label} style={{ '--zero': part('0') } as CSSProperties}>
      {rows.map((r) => (
        <li
          key={r.key}
          className={`${r.key === 'theirs' || r.key === 'yours' || r.key === 'bitcoin' ? `end ${r.key}` : 'step'} ${r.tone}`}
          style={ends(r.range?.least ?? r.from, r.range?.most ?? r.to)}
        >
          <span className="name">{r.name}</span>
          <i aria-hidden>
            {r.range ? (
              <>
                <s style={ends('0', nearest(r.range.least, r.range.most))} />
                <u style={ends(r.range.least, r.range.most)} />
              </>
            ) : r.says || !waits ? (
              <s style={ends(r.from, r.to)} />
            ) : null}
          </i>
          <b className="n">{r.says || (waits ? '…' : '')}</b>
        </li>
      ))}
    </ol>
  );
}
/** The end of a range that is nearer to nothing: up to there it is certain. With a gain at one end and a loss at the other, nothing is. */
const nearest = (least: string, most: string): string => {
  const [a, b] = [toPixel(least), toPixel(most)];
  return a > 0 ? least : b < 0 ? most : '0';
};
