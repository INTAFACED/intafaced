/** The chart of a coin on the phone for whoever studies it: the desk's own, under a finger. This file and the desk's chart come only when it is opened. */
import { useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cmp, fromPixel, toPixel } from '../../base/dec.ts';
import { keptOnce } from '../../base/kept.ts';
import { still } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Known, Live, Market, Plug } from '../../plug.ts';
import type { Mark } from '../columns/chart.tsx';
import { priced, usePlug } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import { alike, isOn, ownIn, pressed, setsOf, words } from '../desk/chart/chart-sets.ts';
import { Slot } from '../desk/chart/loop.ts';
import type { Mark as Line } from '../desk/chart/marks.ts';
import type { Setup } from '../desk/chart/stage.ts';
import { INKS, nameOf, studyOf, type Ink, type Used } from '../desk/chart/studies.ts';
import { plotInk } from '../desk/look/chart.ts';
import type { Held, Hands } from '../desk/parts.ts';
import { chartSettings } from '../desk/parts/scan-charts.ts';
import { look } from '../glass/tone.ts';
import { takes } from './finger.tsx';
import type { Any } from './opens.ts';
import { BehindSheet } from './pool.tsx';
import { PhoneStage, phoneInks } from './study-stage.ts';
import { thumb } from './study-thumb.ts';
import type { Choice, StudyStep } from './study-way.ts';
import type { Spot } from './there.tsx';
import { tick } from './touch.ts';

const NOTHING: Live<Held | null> = still({ is: 'known', value: null, at: 0 });
/** One list for good: another one would be another comparison. */
const ALONE: readonly string[] = [];
const quiet = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** What can be read of the indicators. One that this version doesn't know is left out, and the others stand. */
export const usedOf = (raw: readonly unknown[]): readonly Used[] =>
  raw.flatMap((one) => chartSettings([{ studies: [one] }])?.[0]?.studies ?? []);
export const stripsOf = (all: readonly Used[]): number => all.filter((u) => !u.hidden && studyOf(u.id)?.on === 'lane').length;

export interface StudyProps {
  id: string;
  m: Market;
  /** What it is called. */ name: string;
  step: StudyStep;
  studies: Choice['studies'];
  volume: boolean;
  own: readonly Mark[];
  spot: Spot;
  at: Dec | null;
  height: number | null;
  says: ReactNode;
  go(page: Any): void;
}
export function Study({ id, m, name, step, studies, volume, own, spot, at, height, says, go }: StudyProps): JSX.Element {
  const plug = usePlug(),
    covered = useContext(BehindSheet),
    box = useRef<HTMLDivElement>(null),
    loupe = useRef<HTMLDivElement>(null),
    glass = useRef<HTMLCanvasElement>(null),
    finger = useRef({ x: 0, y: 0 }),
    [stage, put] = useState<PhoneStage | null>(null),
    [held, hold] = useState(false),
    setup = useRef<Setup>(null!),
    latest = useRef({ own, at, go, whole: height === null, covered });
  latest.current = { own, at, go, whole: height === null, covered };
  const next: Setup = {
    iv: step,
    style: 'candles',
    scale: 'linear',
    volume,
    mine: true,
    studies: useUsed(studies),
    vs: ALONE,
  };
  const was = setup.current;
  if (!was || was.iv !== next.iv || was.volume !== next.volume || was.studies !== next.studies) setup.current = next;

  useLayoutEffect(() => {
    const el = box.current!,
      back = phoneInks(),
      hands: Hands = {
        press: () => {},
        review: () => {},
        open: () => {},
        held: NOTHING,
      };
    const one = new PhoneStage(el, [...el.querySelectorAll('canvas')], plug, m, setup.current, {
      hands,
      say: () => {},
      menu: () => {},
      drawn: () => {},
      tool: () => {},
      write: () => {},
      still: quiet(),
    });
    one.hear(latest.current.own, latest.current.at);
    one.showReady();
    put(one);
    let passed: number | null = null;
    /** Ticks when the price in the hand passes one of the lines that end or began a trade. */
    const cross = (v: number): void => {
      if (passed !== null)
        for (const q of latest.current.own) {
          const line = toPixel(q.price);
          if (passed < line !== v < line) {
            tick(q.kind === 'entry' ? 9 : 6);
            break;
          }
        }
      passed = v;
    };
    const pull = (y: number): void => {
      const v = one.priceTo(y);
      if (!(v > 0)) return;
      cross(v);
      spot.set(fromPixel(v, m.priceStep(v.toFixed(8))));
    };
    const end = thumb(el, {
      board: () => (latest.current.covered ? null : one),
      takes: (p) => {
        const l = one.line();
        return l && p.y < one.floor ? takes(p, l.y, l.grip) : null;
      },
      holds: (on, t) => {
        if (t) finger.current = { x: t.clientX, y: t.clientY };
        if (on && t && passed === null) tick(4);
        if (!on) passed = null;
        one.still(on);
        hold(on);
      },
      pull,
      tap: (x, y) => {
        const line = one.tapped(x, y);
        if (line) {
          const page = pageOf(line, id, m.id, latest.current.own);
          if (page) latest.current.go(page);
          return;
        }
        if (x >= one.plot || y > one.floor) return;
        tick(4);
        pull(y);
      },
      // Lying down there is no card with its price to close: a tap on the line does it.
      off: () => spot.set(null),
      whole: () => latest.current.whole,
    });
    const colours = look.watch(() => {
      phoneInks();
      one.repaint();
    });
    return () => {
      colours();
      end();
      one.end();
      back();
    };
  }, [plug, m, id, spot]);
  const drawn = setup.current;
  useLayoutEffect(() => stage?.change(drawn), [stage, drawn]);
  useLayoutEffect(() => stage?.hear(own, at), [stage, own, at]);
  useLayoutEffect(() => {
    if (!stage) return;
    if (covered) stage.pause();
    else stage.resume();
  }, [stage, covered]);

  useLayoutEffect(() => {
    const l = loupe.current;
    if (!held || !l || !at || !stage) return;
    const { x, y } = finger.current,
      w = l.offsetWidth,
      h = l.offsetHeight,
      high = y - 58 - h,
      over = high > 14;
    l.style.transform = `translate3d(${over ? Math.max(10, Math.min(innerWidth - w - 10, x - w / 2)) : x > innerWidth / 2 ? 12 : innerWidth - w - 12}px,${over ? high : Math.max(14, y - h / 2)}px,0)`;
    const run = requestAnimationFrame(() => {
      if (glass.current) stage.loupe(glass.current, at);
    });
    return () => cancelAnimationFrame(run);
  }, [held, at, says, stage]);
  return (
    <div className="finger study" ref={box} style={height === null ? undefined : { height }}>
      <canvas />
      <canvas />
      <canvas role="img" aria-label={`${name}, candles of ${step}`} />
      {stage ? <Around stage={stage} held={held} /> : null}
      {held && at
        ? createPortal(
            <div className="loupe" ref={loupe} aria-hidden>
              <canvas ref={glass} />
              <b data-open>
                {m.quote === 'USDC' ? '$' : ''}
                {priced(m, at)}
              </b>
              {says ? <span>{says}</span> : null}
            </div>,
            box.current?.closest('.ph') ?? document.body,
          )
        : null}
    </div>
  );
}
/** The same list for the same indicators, so that a price that ticks works nothing out again. */
function useUsed(raw: Choice['studies']): readonly Used[] {
  const kept = useRef<{ raw: Choice['studies']; is: readonly Used[] }>(null);
  if (kept.current?.raw !== raw) {
    const is = usedOf(raw),
      was = kept.current?.is;
    kept.current = { raw, is: was && alike(was, is) ? was : is };
  }
  return kept.current!.is;
}
/** What stands over it: why there is nothing yet, and the way back to now. */
function Around({ stage, held }: { stage: PhoneStage; held: boolean }): JSX.Element {
  const state = useSyncExternalStore(stage.state.watch, stage.state.read),
    away = useSyncExternalStore(stage.away.watch, stage.away.read),
    none = !stage.candles.length;
  return (
    <>
      {none ? <p className="st-none">{state.is === 'unknown' ? 'Its past can’t be read right now' : 'Reading prices…'}</p> : null}
      {away && !none && !held ? (
        <button type="button" className="st-now" aria-label="Back to now" onClick={stage.home}>
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M3.500 4l4 4-4 4M8 4l4 4-4 4" />
          </svg>
        </button>
      ) : null}
    </>
  );
}
/** Where a line of theirs is changed: the page that a press on it opens everywhere else on the phone. */
export function pageOf(l: Line, id: string, market: string, own: readonly Mark[]): Any | null {
  const { value: at } = l;
  const of = own.find(({ price }) => cmp(price, at) === 0)?.of ?? market;
  if (l.kind === 'stop' || l.kind === 'target') return { k: 'exit', id, market: of, what: l.kind };
  if (l.kind === 'order' && l.id) return { k: 'order', id: l.id };
  if (l.kind === 'alert') return { k: 'alert', id, market };
  return null;
}

// ---------------------------------------------------------------- the indicators

/** What traders really put on a chart. Everything else is the desk's, and comes along in a set they saved there. */
const OFFERED: readonly (readonly [id: string, p: readonly number[]])[] = [
  ['ema', [9]],
  ['ema', [21]],
  ['ema', [50]],
  ['ema', [200]],
  ['sma', [50]],
  ['sma', [200]],
  ['vwap', [1]],
  ['rsi', [14]],
];
const same = (u: Pick<Used, 'id' | 'p'>, id: string, p: readonly number[]): boolean => u.id === id && u.p.join() === p.join();
/** As a chart takes a new one: in an ink that no other line on the prices has yet. */
export function added(all: readonly Used[], id: string, p: readonly number[]): readonly Used[] {
  if (all.some((u) => same(u, id, p))) return all;
  const mine = studyOf(id)?.traces[0]?.ink,
    taken = new Set<Ink | undefined>(all.filter((u) => studyOf(u.id)?.on === 'price').map((u) => u.ink ?? studyOf(u.id)?.traces[0]?.ink)),
    free = studyOf(id)?.on === 'price' && taken.has(mine) ? INKS.find((i) => !taken.has(i)) : undefined;
  return [...all, { key: `${id}${Date.now().toString(36)}${all.length}`, id, p, ...(free ? { ink: free } : {}) }];
}
/** What is kept of it: never without how many strips it takes. */
export const withStudies = (studies: readonly Used[]): Pick<Choice, 'studies' | 'strips'> => ({ studies, strips: stripsOf(studies) });

export interface MenuProps {
  choice: Choice;
  set(next: Partial<Choice>): void;
}
export function StudyMenu({ choice, set }: MenuProps): JSX.Element {
  const plug: Plug = usePlug(),
    now = useUsed(choice.studies),
    raw = useKeptSets(plug),
    sets = setsOf(known(raw)),
    put = (studies: readonly Used[]): void => {
      tick(4);
      set(withStudies(studies));
    },
    others = now.filter((u) => !OFFERED.some(([id, p]) => same(u, id, p)));
  const dot = (u: Used | undefined, id: string): JSX.Element => {
    const s = studyOf(id);
    return <i style={{ background: plotInk[u?.ink ?? s?.traces[0]?.ink ?? 'pale'] }} />;
  };
  return (
    <div className="st-menu float" role="group" aria-label="Indicators">
      {sets.length ? (
        <>
          <p>Your sets</p>
          <div className="st-sets">
            {sets.map((one) => {
              const on = isOn(one, now);
              return (
                <button key={one.id} type="button" aria-pressed={on} onClick={() => put(on && !ownIn(one) ? [] : pressed(one, now))}>
                  <b>{one.name}</b>
                  <small>{words(one)}</small>
                </button>
              );
            })}
          </div>
        </>
      ) : null}
      <div className="st-all">
        {OFFERED.map(([id, p]) => {
          const on = now.find((u) => same(u, id, p));
          return (
            <button
              key={id + p.join()}
              type="button"
              aria-pressed={!!on}
              onClick={() => put(on ? now.filter((u) => u !== on) : added(now, id, p))}
            >
              {on ? dot(on, id) : null}
              {id === 'vwap' ? 'VWAP' : nameOf({ key: '', id, p })}
            </button>
          );
        })}
        {others.map((u) => (
          <button key={u.key} type="button" aria-pressed onClick={() => put(now.filter((x) => x !== u))}>
            {dot(u, u.id)}
            {nameOf(u)}
          </button>
        ))}
        <button
          type="button"
          aria-pressed={choice.volume}
          onClick={() => {
            tick(4);
            set({ volume: !choice.volume });
          }}
        >
          Volume
        </button>
      </div>
    </div>
  );
}
const NO_SETS = new Slot<Known<readonly unknown[]>>({ is: 'known', value: [], at: 0 });
/** The list the desk keeps. */
function useKeptSets(plug: Plug): Known<readonly unknown[]> {
  const [of] = useState<Live<readonly unknown[]>>(() =>
    plug.kept ? keptOnce(plug, 'desk:chart-sets', () => plug.kept!<readonly unknown[]>('desk:chart-sets', [])) : NO_SETS,
  );
  return useLive(of);
}
