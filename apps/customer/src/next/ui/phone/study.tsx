/** The chart of a coin on the phone for whoever studies it: the desk's own, under a finger. This file and the desk's chart come only when it is opened. */
import { useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cmp, div, fromPixel, sub, toPixel } from '../../base/dec.ts';
import { keptOnce } from '../../base/kept.ts';
import { still } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import { losesAt, winsAt } from '../../base/exits.ts';
import type { Dec, Known, Live, Market, Plug } from '../../plug.ts';
import type { Mark } from '../columns/chart.tsx';
import { DateMarks } from '../columns/dates-way.tsx';
import { cash, pct, plain, priced, tone, usePlug } from '../columns/kit.tsx';
import { known } from '../columns/trail.ts';
import { alike, isOn, ownIn, pressed, setsOf, words } from '../desk/chart/chart-sets.ts';
import { isAnchor, MOST_BANDS } from '../desk/chart/anchors.ts';
import { CITIES, hoursOf } from '../desk/chart/city-sessions.ts';
import { NONE, SHAPES, type Drawing, type Drawings, type Shape, type Shelf } from '../desk/chart/drawings.ts';
import { Slot } from '../desk/chart/loop.ts';
import type { Mark as Line } from '../desk/chart/marks.ts';
import type { Ears, Setup } from '../desk/chart/stage.ts';
import { INKS, nameOf, studyOf, type Ink, type Used } from '../desk/chart/studies.ts';
import { useDrawn } from '../desk/chart/use-drawn.ts';
import { plotInk } from '../desk/look/chart.ts';
import type { Held, Hands } from '../desk/parts.ts';
import { chartSettings } from '../desk/parts/scan-charts.ts';
import { look } from '../glass/tone.ts';
import { makes } from './cents.ts';
import { takes } from './finger.tsx';
import type { Any } from './opens.ts';
import { BehindSheet } from './pool.tsx';
import { PhoneStage, phoneInks } from './study-stage.ts';
import { thumb } from './study-thumb.ts';
import type { Choice, Pen, StudyStep } from './study-way.ts';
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
  sessions: boolean;
  own: readonly Mark[];
  spot: Spot;
  at: Dec | null;
  height: number | null;
  says: ReactNode;
  go(page: Any): void;
  /** The chart gives its drawing to the row under it. Null: it is gone. */
  lends(pen: Pen | null): void;
}
export function Study({ id, m, name, step, studies, volume, sessions, own, spot, at, height, says, go, lends }: StudyProps): JSX.Element {
  const plug = usePlug(),
    covered = useContext(BehindSheet),
    box = useRef<HTMLDivElement>(null),
    loupe = useRef<HTMLDivElement>(null),
    glass = useRef<HTMLCanvasElement>(null),
    finger = useRef({ x: 0, y: 0 }),
    [stage, put] = useState<PhoneStage | null>(null),
    [held, hold] = useState(false),
    setup = useRef<Setup>(null!),
    large = height === null,
    shelf = useShelfOf(plug, m.id),
    { drawings, latest: fresh, keep } = useDrawn(shelf),
    [tool, take] = useState<Shape | null>(null),
    [writing, write] = useState<Drawing | null>(null),
    [refused, say] = useState(''),
    latest = useRef({ own, at, go, whole: large, covered, keep, fresh, tool });
  latest.current = { own, at, go, whole: large, covered, keep, fresh, tool };
  const next: Setup = {
    iv: step,
    style: 'candles',
    scale: 'linear',
    volume,
    mine: true,
    studies: useUsed(studies),
    vs: ALONE,
    profile: sessions ? 'sessions' : undefined,
  };
  const was = setup.current;
  if (!was || was.iv !== next.iv || was.volume !== next.volume || was.profile !== next.profile || was.studies !== next.studies)
    setup.current = next;

  useLayoutEffect(() => {
    const el = box.current!,
      back = phoneInks(),
      hands: Hands = {
        press: () => {},
        // A line that was pulled only asks: the same review as from every page, and the thumb holds there.
        review: (draft) => latest.current.go({ k: 'sure', draft }),
        open: () => {},
        held: NOTHING,
      },
      ears: Ears = {
        hands,
        say,
        menu: () => {},
        drawn: (next) => latest.current.keep(next),
        latest: () => latest.current.fresh(),
        tool: take,
        write,
        still: quiet(),
      };
    const one = new PhoneStage(el, [...el.querySelectorAll('canvas')], plug, m, setup.current, ears);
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
      hand: (x, y) => {
        if (!latest.current.whole || latest.current.covered) return null;
        const it = one.hand(x, y);
        if (it) tick(4);
        return it;
      },
      tap: (x, y) => {
        const line = one.tapped(x, y);
        if (line) {
          const page = pageOf(line, id, m.id, latest.current.own);
          if (page) latest.current.go(page);
          return;
        }
        if (x >= one.plot || y > one.floor) return;
        if (latest.current.whole) {
          const had = one.picked.read();
          if (one.pick(x, y) || had) {
            tick(4);
            return;
          }
        }
        tick(4);
        // On a line that is worked out the finger means its exact price.
        const on = one.lineNear(x, y, 14);
        if (on) spot.set(on);
        else pull(y);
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
  useLayoutEffect(() => stage?.draw(drawings), [stage, drawings]);
  useLayoutEffect(() => stage?.take(tool), [stage, tool]);
  const picked = useSyncExternalStore(stage?.picked.watch ?? NEVER, () => stage?.picked.read() ?? null),
    one = drawings.find((d) => d.id === picked) ?? null;
  // Its ends stand there only while it is picked.
  useLayoutEffect(() => stage?.draw(stage.drawings), [stage, picked]);
  // Small again: nothing is in the hand, and a finger scrolls the page.
  useLayoutEffect(() => {
    if (!stage) return;
    stage.whole = large;
    stage.repaint();
    if (large) return;
    take(null);
    write(null);
    stage.picked.set(null);
  }, [large, stage]);
  useLayoutEffect(() => {
    lends(stage && large ? { stage, tool, take, one, writing, write, some: drawings.length > 0 } : null);
  }, [stage, large, tool, one, writing, drawings, lends]);
  useLayoutEffect(() => () => lends(null), [lends]);
  useEffect(() => {
    if (!refused) return;
    const t = setTimeout(() => say(''), 4000);
    return () => clearTimeout(t);
  }, [refused]);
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
      {stage ? <DateMarks plug={plug} m={m} stage={stage} thumb /> : null}
      {stage && large ? <Aimed stage={stage} m={m} /> : null}
      {stage && large ? <Pulled stage={stage} m={m} /> : null}
      {refused ? (
        <p className="st-said" role="status">
          {plain(refused)}
        </p>
      ) : null}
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
const NEVER = (): (() => void) => () => {};
/** Where a card of `w` by `h` stands over a place of the chart, clear of the finger on it: above it, and beside it where there is no room above. */
function clearOf(el: HTMLElement | null, x: number, y: number): void {
  const box = el?.offsetParent as HTMLElement | null;
  if (!el || !box) return;
  const w = el.offsetWidth,
    h = el.offsetHeight,
    over = y - h - 46 > 0,
    left = over ? x - w / 2 : x > box.offsetWidth / 2 ? x - w - 62 : x + 62;
  const within = (to: number, size: number, room: number): number => Math.max(4, Math.min(room - size - 4, to));
  el.style.translate = [within(left, w, box.offsetWidth), within(over ? y - h - 46 : y - h / 2, h, box.offsetHeight)]
    .map((n) => `${n}px`)
    .join(' ');
}
/** The point of a shape while the finger lies over it: a piece of the chart, its price, and how far it is from the point before. */
function Aimed({ stage, m }: { stage: PhoneStage; m: Market }): JSX.Element | null {
  const at = useSyncExternalStore(stage.aim.watch, stage.aim.read),
    card = useRef<HTMLDivElement>(null),
    glass = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    if (!at) return;
    clearOf(card.current, at.x, at.y);
    const run = requestAnimationFrame(() => glass.current && stage.loupe(glass.current, at.price, at.x));
    return () => cancelAnimationFrame(run);
  }, [stage, at]);
  if (!at) return null;
  const far = at.from && cmp(at.from, '0') > 0 ? div(sub(at.price, at.from), at.from, 'half-up') : null;
  return (
    <div className="loupe aim" ref={card} aria-hidden>
      <canvas ref={glass} />
      <b>{priced(m, at.price)}</b>
      {far && cmp(far, '0') !== 0 ? <span className={tone(far)}>{pct(far, 2)}</span> : null}
    </div>
  );
}
/** A line of theirs in the hand: what it would mean there, in the engine's own figures. */
function Pulled({ stage, m }: { stage: PhoneStage; m: Market }): JSX.Element | null {
  const plug = usePlug(),
    it = useSyncExternalStore(stage.card.watch, stage.card.read),
    now = it?.is === 'drag' && !it.still ? it : null,
    card = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (now) clearOf(card.current, now.x, now.y);
  });
  if (!now) return null;
  const v = now.draft ? plug.preview(now.draft) : null,
    no = v?.problems.find((x) => x.weight === 'stops'),
    result =
      now.as === 'stop'
        ? losesAt(now.draft, v)
        : now.as === 'target'
          ? v?.targets
            ? (v.targets.find((x) => cmp(x.at, now.price) === 0)?.makes ?? null)
            : winsAt(v)
          : null,
    name = now.mark.kind === 'entry' ? (now.as === 'stop' ? 'New stop loss' : 'New take profit') : now.mark.name;
  return (
    <div className="loupe pulled" ref={card} role="status">
      <span>{name}</span>
      <b>{priced(m, now.price)}</b>
      {no ? (
        <span className="down">{plain(no.words)}</span>
      ) : result ? (
        <span className={tone(result)}>{makes(result)}</span>
      ) : now.as === 'price' && v?.value ? (
        <span>{cash(v.value)}</span>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- drawing

/** Nothing keeps it here: then what is drawn stands as long as the page does. */
const LOOSE = new WeakMap<Plug, Map<string, Live<Drawings> & Shelf>>();
function useShelfOf(plug: Plug, market: string): Live<Drawings> & Shelf {
  const name = `desk:drawings:${market}`,
    [all] = useState(() => LOOSE.get(plug) ?? new Map<string, Live<Drawings> & Shelf>());
  if (plug.kept) return keptOnce(plug, name, () => plug.kept!<Drawings>(`desk:drawings:${market}`, NONE));
  LOOSE.set(plug, all);
  let one = all.get(name);
  if (!one) {
    const slot = new Slot<Known<Drawings>>({ is: 'known', value: NONE, at: 0 });
    one = { read: slot.read, watch: slot.watch, set: (value) => slot.set({ is: 'known', value, at: Date.now() }) };
    all.set(name, one);
  }
  return one;
}
const SHORT: Partial<Record<Shape, string>> = { fib: 'Fib', profile: 'Profile', vwap: 'VWAP', long: 'Long', short: 'Short' };
const Glyph = ({ d }: { d: string }): JSX.Element => (
  <svg viewBox="0 0 24 24" aria-hidden>
    <path d={d} />
  </svg>
);
/** Under the chart while somebody draws: the shapes, and for the one that is picked its colours and what can be done to it. */
export function DrawRow({ pen, done, tell }: { pen: Pen; done(): void; tell(since: number): void }): JSX.Element {
  const { stage, tool, take, one, writing, write, some } = pen;
  if (writing) return <Note key={writing.id} pen={pen} d={writing} done={() => write(null)} />;
  if (one)
    return (
      <div className="st-pen" role="toolbar" aria-label="Drawing">
        <div>
          {INKS.filter((i) => i !== 'sand').map((i) => (
            <button
              key={i}
              type="button"
              className="dot"
              aria-label={i}
              aria-pressed={(one.ink ?? (isAnchor(one) ? 'lilac' : 'pale')) === i}
              onClick={() => {
                tick(4);
                stage.alter(one.id, { ink: i });
              }}
            >
              <i style={{ background: plotInk[i] }} />
            </button>
          ))}
          {one.shape === 'text' || one.shape === 'level' ? (
            <button type="button" onClick={() => write(one)}>
              <Glyph d="M5 6V4h14v2M12 4v16M9 20h6" />
              Words
            </button>
          ) : null}
          <button type="button" aria-pressed={!!one.locked} onClick={() => stage.alter(one.id, { locked: !one.locked })}>
            <Glyph d="M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3" />
            {one.locked ? 'Unlock' : 'Lock'}
          </button>
          {isAnchor(one) ? (
            <button type="button" onClick={() => stage.alter(one.id, { bands: ((one.bands ?? 0) + 1) % (MOST_BANDS + 1) })}>
              <Glyph d="M3 8c6-4 12 4 18 0M3 16c6-4 12 4 18 0" />
              {one.bands ? `Bands ±${one.bands}σ` : 'Bands'}
            </button>
          ) : null}
          {isAnchor(one) ? (
            <button type="button" onClick={() => tell(one.at[0]!.t)}>
              <Glyph d="M6 17V11a6 6 0 0 1 12 0v6l1.500 2h-15zM10 21h4" />
              Alert
            </button>
          ) : (
            <button type="button" onClick={() => stage.copy(one.id)}>
              <Glyph d="M9 9h11v11H9zM5 15H4V4h11v1" />
              Copy
            </button>
          )}
          <button type="button" onClick={() => stage.drop(one.id)}>
            <Glyph d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" />
            Remove
          </button>
        </div>
        <button type="button" onClick={() => stage.picked.set(null)}>
          <Glyph d="M5 12.500l4.500 4.500L19 7.500" />
          Done
        </button>
      </div>
    );
  return (
    <div className="st-pen" role="toolbar" aria-label="Draw">
      <div className="shapes">
        {SHAPES.map((x) => (
          <button
            key={x.shape}
            type="button"
            aria-label={x.name}
            aria-pressed={tool === x.shape}
            onClick={() => {
              tick(4);
              take(tool === x.shape ? null : x.shape);
            }}
          >
            <Glyph d={x.icon} />
            {SHORT[x.shape] ?? x.name}
          </button>
        ))}
      </div>
      {some ? (
        <button type="button" onClick={() => stage.undo()}>
          <Glyph d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
          Undo
        </button>
      ) : null}
      <button
        type="button"
        onClick={() => {
          take(null);
          done();
        }}
      >
        <Glyph d="M5 12.500l4.500 4.500L19 7.500" />
        Done
      </button>
    </div>
  );
}
function Note({ pen: { stage }, d, done }: { pen: Pen; d: Drawing; done(): void }): JSX.Element {
  const [text, type] = useState(d.words ?? ''),
    end = (): void => {
      const said = text.trim();
      if (said && said !== d.words) stage.alter(d.id, { words: said });
      else if (d.shape === 'text' && !d.words && !said) stage.drop(d.id);
      done();
    };
  return (
    <form
      className="st-pen note"
      onSubmit={(e) => {
        e.preventDefault();
        end();
      }}
    >
      <input
        autoFocus
        aria-label="Words on the chart"
        placeholder="Write a note"
        maxLength={80}
        enterKeyHint="done"
        value={text}
        onChange={(e) => type(e.target.value)}
      />
      <button type="submit">
        <Glyph d="M5 12.500l4.500 4.500L19 7.500" />
        Done
      </button>
    </form>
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
    others = now.filter(
      (u) => !OFFERED.some(([id, p]) => same(u, id, p)) && !sets.some((one) => ownIn(one) && one.studies[0]!.id === u.id),
    );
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
              const on = isOn(one, now),
                own = ownIn(one);
              return (
                <button key={one.id} type="button" aria-pressed={on} onClick={() => put(on && !own ? [] : pressed(one, now))}>
                  <b>{one.name}</b>
                  {own?.text === one.name ? null : <small>{own?.text ?? words(one)}</small>}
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
        <button
          type="button"
          className="st-wide"
          aria-pressed={choice.sessions}
          onClick={() => {
            tick(4);
            set({ sessions: !choice.sessions });
          }}
        >
          Volume by session
        </button>
      </div>
      {choice.sessions ? <Hours now={plug.replayAt ?? Date.now()} /> : null}
    </div>
  );
}
/** Which hours are meant, by the clock of each city and by theirs. */
function Hours({ now }: { now: number }): JSX.Element {
  return (
    <table className="st-hours">
      <tbody>
        {CITIES.map((c) => {
          const { there, here } = hoursOf(c, now);
          return (
            <tr key={c.id}>
              <th scope="row" style={{ color: plotInk[c.ink] }}>
                {c.name}
              </th>
              <td>
                {there} {c.city}
              </td>
              <td>{here ? `${here} here` : null}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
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
