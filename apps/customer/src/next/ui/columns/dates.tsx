/**
 * The few dates that move whole markets, on the time axis of a chart: a small mark each, and behind it what it is, when, and who publishes it. It only asks
 * the chart where a moment lies. The chart knows nothing of it.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type JSX, type KeyboardEvent } from 'react';
import { CALLED, atTime, doubts, fromNow, fromOf, leftTill, nextOf, touches } from '../../base/big-dates.ts';
import { still } from '../../base/known.ts';
import { known, useLive, useNow } from '../../base/use-live.ts';
import type { Live, Market, Plug, Time } from '../../plug.ts';
import type { BigDate, BigDates } from '../../plug/big-dates.ts';
import './dates.css';

const NONE: Live<BigDates | null> = still({ is: 'known', value: null, at: 0 });
const DAY = 86_400_000;
/** What it has to know of a chart. */
export interface Axis {
  /** Another number with every new picture of it. */
  readonly view: { read(): number; watch(hear: () => void): () => void };
  xAt(t: Time): number;
  readonly plotWidth: number;
}
interface Spot {
  readonly x: number;
  readonly of: readonly BigDate[];
}
/** Those that would lie on top of each other are one mark. */
export function spotsOf(dates: readonly BigDate[], { xAt, plotWidth }: Pick<Axis, 'xAt' | 'plotWidth'>, apart: number): readonly Spot[] {
  const out: { x: number; of: BigDate[] }[] = [];
  for (const one of dates) {
    const x = Math.round(xAt(one.at)),
      last = out.at(-1);
    if (x < 8 || x > plotWidth - 8) continue;
    if (last && x - last.x < apart) last.of.push(one);
    else out.push({ x, of: [one] });
  }
  return out;
}
const names = (of: readonly BigDate[]): string => of.map((one) => CALLED[one.kind].name).join(', ');
const idOf = (of: readonly BigDate[]): string => `${of[0]!.kind} ${of[0]!.at}`;

/** What it is, when on their own clock, how sure, and where it comes from. */
function Told({ all, of, now }: { all: BigDates; of: readonly BigDate[]; now: Time }): JSX.Element {
  // A mark of a chart that shows years stands for many.
  const shown = of.length > 4 ? of.slice(-4) : of;
  return (
    <>
      {shown.map((one) => {
        const { name, by } = CALLED[one.kind],
          from = fromOf(all, one);
        return (
          <div key={idOf([one])} className="bigDate">
            <b>{name}</b>
            <p>
              {atTime(one.at)} <span>{fromNow(one.at, now)}</span>
            </p>
            {doubts(all, one, now).map((words) => (
              <p key={words} className="doubt">
                {words}
              </p>
            ))}
            {by && from?.yearly ? <p>From a yearly schedule. A later move doesn’t show here</p> : null}
            {from ? (
              <a href={by?.[1] ?? from.url} target="_blank" rel="noreferrer">
                {by?.[0] ?? from.name}
              </a>
            ) : null}
          </div>
        );
      })}
      {of.length > shown.length ? <p>{`And ${of.length - shown.length} before. Zoom in to see them`}</p> : null}
    </>
  );
}

export interface DatesProps {
  plug: Plug;
  m: Market;
  stage: Axis;
  /** Under a thumb a mark takes more room, and what comes next stands under the chart (`NextDate`) instead of in its corner. */
  thumb?: boolean;
}
export function Dates({ plug, m, stage, thumb = false }: DatesProps): JSX.Element | null {
  const all = known(useLive(plug.dates ?? NONE));
  // What is played back is another day, and nobody knows which dates stood in the calendar then.
  return all && plug.replayAt === undefined ? <Marks all={all} m={m} stage={stage} thumb={thumb} /> : null;
}
function Marks({ all, m, stage, thumb }: { all: BigDates; m: Market; stage: Axis; thumb: boolean }): JSX.Element {
  useSyncExternalStore(stage.view.watch, stage.view.read);
  const now = useNow(15_000),
    [open, show] = useState<string | null>(null),
    box = useRef<HTMLDivElement>(null),
    mine = all.dates.filter(({ kind }) => touches(kind, m)),
    spots = spotsOf(mine, stage, thumb ? 44 : 18),
    next = thumb
      ? undefined
      : nextOf(all, now).find(({ kind, at }) => touches(kind, m) && at - now <= DAY && stage.xAt(at) > stage.plotWidth - 8),
    later = next ? mine.filter((one) => one.at === next.at && !one.gone) : [],
    at = open === 'next' ? (next ? { x: stage.plotWidth, of: later } : null) : (spots.find(({ of }) => idOf(of) === open) ?? null),
    shut = at === null;
  useEffect(() => {
    if (shut) return;
    const away = (e: Event): void => {
      if (!box.current?.contains(e.target as Node)) show(null);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [shut]);
  // The chart takes every finger and every key that falls on it, and these are not for it.
  useEffect(() => {
    const el = box.current!,
      keep = (e: Event): void => e.stopPropagation(),
      all = ['touchstart', 'pointerdown', 'mousedown', 'dblclick'];
    for (const name of all) el.addEventListener(name, keep, { passive: true });
    return () => all.forEach((name) => el.removeEventListener(name, keep));
  }, []);
  const key = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' || shut) return;
    e.stopPropagation();
    show(null);
    box.current?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
  };
  const press = (id: string) => ({
    type: 'button' as const,
    'aria-expanded': open === id,
    onClick: () => show(open === id ? null : id),
  });
  return (
    <div className="bigDates" ref={box} onKeyDown={key}>
      {spots.map(({ x, of }) => (
        <button
          key={idOf(of)}
          {...press(idOf(of))}
          className={`mark${of.every((one) => one.gone) ? ' gone' : ''}${of[0]!.at > now ? ' ahead' : ''}`}
          aria-label={`${names(of)}, ${atTime(of[0]!.at)}`}
          style={{ left: x }}
        />
      ))}
      {next ? (
        <button {...press('next')} className="next" style={{ right: `calc(100% - ${stage.plotWidth}px)` }}>
          {CALLED[next.kind].short} <span>{leftTill(next.at, now)}</span>
        </button>
      ) : null}
      {at ? (
        <div
          className="card"
          role="group"
          aria-label={names(at.of)}
          style={{ '--x': `${at.x}px`, '--most': `${stage.plotWidth}px` } as CSSProperties}
        >
          <Told all={all} of={at.of} now={now} />
        </div>
      ) : null}
    </div>
  );
}

/** For a page without room in the chart's corner: what comes within a day, in one row that opens. Nothing comes: nothing stands there. */
export interface NextDateProps {
  plug: Plug;
  m: Market;
}
export function NextDate({ plug, m }: NextDateProps): JSX.Element | null {
  const all = known(useLive(plug.dates ?? NONE)),
    now = useNow(15_000),
    next = all && plug.replayAt === undefined ? nextOf(all, now).filter(({ kind, at }) => touches(kind, m) && at - now <= DAY) : [];
  if (!all || !next[0]) return null;
  return (
    <details className="nextDate">
      <summary>
        {CALLED[next[0].kind].name} <span>{fromNow(next[0].at, now)}</span>
      </summary>
      <Told all={all} of={next} now={now} />
    </details>
  );
}
