/**
 * The market of today as one picture, for somebody the app knows nothing about yet: each market is one bar, from the one that rose most to the one
 * that fell most. It stands where a person's own line stands once they are in. The Mac and the phone draw the same one.
 */
import { useMemo, useRef, useState, type CSSProperties, type JSX } from 'react';
import { pct, tone, useKnown, useOpen, usePlug } from './kit.tsx';
import { useWhy } from './state.tsx';
import './today.css';

interface Bar {
  id: string;
  name: string;
  day: string;
  by: number;
}
/** A side with little in it keeps so much of the height that its bars can still be seen. */
const LEAST = 0.12;

/** Nobody is signed in: Home holds what anybody may see. `under`: they are at the door over it, and until they are through, what they saw stays. */
export function useVisits(under: boolean): boolean {
  const visitor = useKnown(usePlug().who)?.as === 'visitor',
    was = useRef(visitor);
  was.current = visitor || (was.current && under);
  return was.current;
}

export function Today(): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    read = plug.daily?.moved(),
    moved = useKnown(read),
    board = useKnown(plug.daily?.board),
    assets = useKnown(plug.daily?.assets),
    why = useWhy('The market', read),
    [on, point] = useState<number | null>(null);
  const bars = useMemo<readonly Bar[]>(
    () =>
      (assets ?? [])
        .flatMap((a) => {
          const row = board?.rows[a.id];
          return row?.counts && Number(row.day) ? [{ id: a.id, name: a.name ?? a.symbol, day: row.day!, by: Number(row.day) }] : [];
        })
        .sort((a, b) => b.by - a.by),
    [assets, board],
  );
  if (!moved) return <p className="td-why">{why}</p>;
  const first = bars[0],
    last = bars.at(-1),
    up = Math.max(first?.by ?? 0, 0),
    down = Math.max(-(last?.by ?? 0), 0),
    /** Where the line of "as yesterday" lies, from the top. */ zero = !up
      ? 0
      : !down
        ? 1
        : Math.min(1 - LEAST, Math.max(LEAST, up / (up + down))),
    hot = on === null ? null : (bars[on] ?? null);
  const at = (e: { clientX: number; currentTarget: Element }): number => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(bars.length - 1, Math.floor(((e.clientX - r.left) / r.width) * bars.length)));
  };
  return (
    <div className="td">
      <div className="td-sum">
        <h2>Markets today</h2>
        <strong>
          {moved.rose} rose<i>, {moved.fell} fell</i>
        </strong>
        <p>
          {hot ? (
            <>
              {hot.name} <span className={tone(hot.day)}>{pct(hot.day)}</span>
            </>
          ) : (
            'in the last 24 hours'
          )}
        </p>
      </div>
      {first && last ? (
        <div
          className="td-bars"
          style={{ '--zero': zero } as CSSProperties}
          onPointerMove={(e) => (e.pointerType === 'mouse' ? point(at(e)) : undefined)}
          onPointerLeave={() => point(null)}
          onClick={(e) => open('', { k: 'coin', id: bars[at(e)]!.id })}
          aria-hidden
        >
          {bars.map((b, i) => (
            <i
              key={i}
              className={`${b.by > 0 ? 'up' : 'down'}${i === on ? ' on' : ''}`}
              style={{ '--i': i, '--n': bars.length, '--by': Math.abs(b.by) / (b.by > 0 ? up : down) } as CSSProperties}
            />
          ))}
          <span className="td-end">
            {first.name} <b className={tone(first.day)}>{pct(first.day)}</b>
          </span>
          <span className="td-end last">
            {last.name} <b className={tone(last.day)}>{pct(last.day)}</b>
          </span>
        </div>
      ) : null}
    </div>
  );
}
