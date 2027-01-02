/**
 * The market of today as one picture, for somebody the app knows nothing about yet: each market is one bar, from the one that rose most to the one
 * that fell most. It stands where a person's own line stands once they are in. The Mac and the phone draw the same one.
 */
import { dayIn } from '../../base/day.ts';
import { NyMark } from '../../base/day-words.tsx';
import { Fragment, useMemo, useRef, useState, type CSSProperties, type JSX } from 'react';
import { useKnown, useOpen, usePlug } from './kit.tsx';
import { pct, tone } from './figure.ts';
import { useWhy } from './state.tsx';
import { reach, scaleOf } from './today-scale.ts';
import './today.css';

import type { Time } from '../../plug.ts';

interface Bar {
  id: string;
  name: string;
  day: string;
  by: number;
  /** The close it counts from; null for 24 hours. */ closed: Time | null;
}
/** A line of a name, and the room the largest that isn't cut has for its own. */
const NAME_PX = 16;
const LEAD_PX = 20;
const FEW = 0.35;

/** Nobody is signed in: Home holds what anybody may see. `under`: they are at the door over it, and until they are through, what they saw stays. */
export function useVisits(under: boolean): boolean {
  const visitor = useKnown(usePlug().who)?.as === 'visitor',
    was = useRef(visitor);
  was.current = visitor || (was.current && under);
  return was.current;
}

export function Today({ covered = false }: { covered?: boolean } = {}): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    read = covered ? undefined : plug.daily?.moved(),
    liveMoved = useKnown(read),
    liveBoard = useKnown(covered ? undefined : plug.daily?.board),
    liveAssets = useKnown(covered ? undefined : plug.daily?.assets),
    kept = useRef({ moved: liveMoved, board: liveBoard, assets: liveAssets });
  if (!covered) kept.current = { moved: liveMoved, board: liveBoard, assets: liveAssets };
  const { moved, board, assets } = covered ? kept.current : { moved: liveMoved, board: liveBoard, assets: liveAssets },
    why = useWhy('The market', read),
    [on, point] = useState<number | null>(null);
  const bars = useMemo<readonly Bar[]>(
    () =>
      (assets ?? [])
        .flatMap((a) => {
          const row = board?.rows[a.id];
          const { move, closed } = dayIn(row);
          return row?.counts && Number(move) ? [{ id: a.id, name: a.name ?? a.symbol, day: move!, by: Number(move), closed }] : [];
        })
        .sort((a, b) => b.by - a.by),
    [assets, board],
  );
  const scale = useMemo(() => scaleOf(bars.map((b) => b.by)), [bars]);
  if (!moved) return <p className="td-why">{why}</p>;
  const { up, one, most, cutUp, cutDown } = scale,
    first = bars[cutUp],
    last = bars[bars.length - 1 - cutDown],
    // Past the others the cut ones stand beside their names.
    over = LEAD_PX + (cutUp ? cutUp * NAME_PX + 4 : 0),
    under = cutDown ? cutDown * NAME_PX + 10 : 0,
    fell = bars.filter((b) => b.by < 0).length,
    /** So few fell that over them the line isn't free as far as a name reaches. */ isFew = fell < bars.length * FEW,
    /** Which of the cut ones at its end this is, the largest first. Null: it is whole. */ cutAt = (i: number): number | null =>
      i < cutUp ? i : i >= bars.length - cutDown ? bars.length - 1 - i : null,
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
              <NyMark closed={hot.closed} />
            </>
          ) : (
            'in the last 24 hours'
          )}
        </p>
      </div>
      {first && last ? (
        <div
          className="td-bars"
          style={{ '--up': up, '--over': `${over}px`, '--under': `${under}px`, '--n': bars.length } as CSSProperties}
          onPointerMove={(e) => (e.pointerType === 'mouse' ? point(at(e)) : undefined)}
          onPointerLeave={() => point(null)}
          onClick={(e) => open('', { k: 'coin', id: bars[at(e)]!.id })}
          aria-hidden
        >
          {bars.map((b, i) => {
            const cut = cutAt(i),
              side = `${b.by > 0 ? 'up' : 'down'}${i === on ? ' on' : ''}`,
              far = Math.min(Math.abs(b.by), most),
              by = Math.round(far * one * 200) / 200,
              lit = most ? Math.round((far / most) * 50) / 50 : 0;
            return (
              <Fragment key={i}>
                <i className={`${side}${cut === null ? '' : ' cut'}`} style={{ '--i': i, '--by': by, '--lit': lit } as CSSProperties} />
                {cut === null ? null : (
                  <i
                    className={`${side} past`}
                    style={{ '--i': i, '--by': most * one, '--reach': reach(cut, b.by > 0 ? cutUp : cutDown) } as CSSProperties}
                  />
                )}
              </Fragment>
            );
          })}
          {cutUp ? <Cut end="up" of={bars.slice(0, cutUp)} far={most * one} /> : null}
          {cutDown ? <Cut end="down" of={bars.slice(-cutDown).reverse()} far={most * one} /> : null}
          {/* On a day when all went one way, the end that moved least is no news, and its name would lie across the others. */}
          {first.by > 0 ? (
            <span className={`td-end${cutUp ? ' after' : ''}`} style={{ '--i': cutUp } as CSSProperties}>
              {first.name} <b className={tone(first.day)}>{pct(first.day)}</b>
              <NyMark closed={first.closed} />
            </span>
          ) : null}
          {last.by < 0 ? (
            <span className={`td-end last${isFew ? ' td-few' : ''}`} style={{ '--i': isFew ? fell : cutDown } as CSSProperties}>
              {last.name} <b className={tone(last.day)}>{pct(last.day)}</b>
              <NyMark closed={last.closed} />
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
/** The break across the ones that ran away, and beside what is past it their names, the largest first. */
const Cut = ({ end, of, far }: { end: 'up' | 'down'; of: readonly Bar[]; far: number }): JSX.Element => (
  <div className={`td-cut ${end}`} style={{ '--by': far, '--of': of.length } as CSSProperties}>
    <u />
    <p>
      {of.map((b) => (
        <span key={b.id}>
          {b.name} <b className={tone(b.day)}>{pct(b.day)}</b>
          <NyMark closed={b.closed} />
        </span>
      ))}
    </p>
  </div>
);
