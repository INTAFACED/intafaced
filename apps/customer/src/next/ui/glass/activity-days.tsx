/** The month as a calendar of glass. The tint of a day is what it made; the blocks in it are its trades, each as large as what it brought: up is won, down is lost. */
import { madeInCents } from '../../base/total.ts';
import { dateWords } from '../columns/locale.ts';
import { memo, useEffect, useEffectEvent, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type JSX } from 'react';
import { useBlank } from '../../base/blank.ts';
import { cutTo, largestFirst } from '../../base/all-of-it.ts';
import { abs, cmp, mul, round } from '../../base/dec.ts';
import type { Dec, Trade } from '../../plug.ts';
import type { Day, Drawn } from '../../plug/money.ts';
import { Face, cash, tone, useKnown, useOpen, usePlug, useSize } from '../columns/kit.tsx';
import { baseOf, coinOf } from '../columns/trail.ts';
import { ENDED, daySpan, keyDay, longDay, plusDays, useLamp, useRoom, type Lit } from './activity-look.ts';
import { Fits } from './parts.tsx';
import { Pane } from './pool.tsx';
import { look as shades } from './tone.ts';
import { useKept, useOnLayout } from '../columns/kept.ts';

type Tint = readonly [number, number, number, number];
const tints = new Map<string, Tint>(),
  NONE: Tint = [0, 0, 0, 0];
/** The same strength gives the same tint, so that the glass isn't laid anew at every price. */
function tintOf(v: number, most: number): Tint {
  if (!v || !most) return NONE;
  const s = Math.round(Math.sqrt(Math.min(1, Math.abs(v) / most)) * 12),
    k = `${v > 0}${s}`;
  let t = tints.get(k);
  if (!t) {
    t = v > 0 ? [0.1, 0.56, 0.38, 0.015 + s * 0.0165] : [0.66, 0.16, 0.32, 0.02 + s * 0.0165];
    tints.set(k, t);
  }
  return t;
}
/** An area for an amount: the widths and heights of all blocks are on one scale. */
const block = (v: number, k: number): { width: number; height: number } => {
  const a = Math.sqrt(Math.abs(v) * k);
  return { width: Math.max(3, a * 0.8), height: Math.max(2, a * 1.25) };
};
export const said = (t: Trade, base: string): string => `${base} ${t.side} ${cash(t.result, true)}, ${ENDED[t.ended]}`;

/** Those of a day's trades that shine, or null. */
const shining =
  (of: readonly Trade[]) =>
  (lit: Lit | null): ReadonlySet<string> | null =>
    lit && of.some((t) => lit.ids.has(t.id)) ? lit.ids : null;
/** The days. While something shines in one of them, everything else in all of them steps back. */
function Shade({ children, ...rest }: ComponentProps<'div'>): JSX.Element {
  const lit = useLamp((x) => x !== null);
  return (
    <div className={`a-days${lit ? ' lit' : ''}`} {...rest}>
      {children}
    </div>
  );
}

interface Placed {
  of: readonly Trade[];
  k: number;
  base(m: string): string;
}
/** From this many trades on, where the clock has no room for them, they stand side by side without a gap, and are drawn: as parts of the page, thousands of them were laid out anew at every look. */
const CROWD = 40,
  /** The same as in the styles of a day that isn't crowded. */ STEPS_BACK = 0.18,
  SHINES = 1.14,
  TURNS_MS = 200;
const calm = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
/** The browser's own count of the dots, unless it plainly forgot how sharp the screen is. */
const dots = (said: number | undefined, px: number): number => {
  const n = px * devicePixelRatio;
  return said !== undefined && Math.abs(said - n) < 2 ? said : Math.round(n);
};
/** What one trade looks like while another one shines, or nothing does. */
interface Glow {
  seen: number;
  bright: number;
}
/** All blocks of a crowded day in one picture. `zero`: how far down the line lies on which nothing was won and nothing lost, 0 to 1. */
const Crowd = memo(function Crowd({ of, k, base, zero }: Placed & { zero: number }): JSX.Element {
  const ink = useRef<HTMLCanvasElement>(null),
    lit = useLamp(shining(of)),
    dim = useLamp((x) => x !== null),
    blank = useBlank(ink),
    size = useRef({ w: 0, h: 0, W: 0, H: 0 }),
    drawn = useRef<{ of: readonly Trade[]; glow: readonly Glow[] } | null>(null),
    frame = useRef(0);
  const { bars, wide, up, down } = useMemo(() => {
    let wide = 0,
      up = 0,
      down = 0;
    const bars = of.map((t) => {
      const v = Number(t.result),
        { width, height } = block(v, k),
        from = wide;
      wide += width;
      if (v >= 0) up = Math.max(up, height);
      else down = Math.max(down, height);
      return { won: v >= 0, from, to: wide, height };
    });
    return { bars, wide, up, down };
  }, [of, k]);
  /** Px on the page for one px of a block: they all get thinner together until they fit. */
  const thin = (): number => Math.min(1, size.current.w / wide);
  const paint = (glow: readonly Glow[]): void => {
    drawn.current = { of, glow };
    const { w, h, W, H } = size.current,
      g = W && H ? ink.current?.getContext('2d') : null;
    if (!g) return;
    const x = (W / w) * thin(),
      y = H / h,
      line = Math.min(Math.max(zero * h, up), h - down),
      { '--u': won, '--d': lost } = shades.read().css,
      rgb = [lost!, won!].map((c) => c.split(',').map(Number));
    g.clearRect(0, 0, W, H);
    bars.forEach((b, i) => {
      const { seen, bright } = glow[i]!,
        left = Math.round(b.from * x),
        right = Math.round(b.to * x),
        top = Math.round((b.won ? line - b.height : line) * y),
        foot = Math.round((b.won ? line : line + b.height) * y),
        // none is ever too thin to be seen: it has a dot of the screen to itself, or shares one
        across = Math.max(1, right - left);
      const fill = g.createLinearGradient(0, top, 0, foot),
        color = rgb[Number(b.won)]!.map((c) => Math.min(255, c * bright)).join();
      fill.addColorStop(0, `rgba(${color},${(b.won ? 0.88 : 0.7) * seen})`);
      fill.addColorStop(1, `rgba(${color},${(b.won ? 0.66 : 0.88) * seen})`);
      g.fillStyle = fill;
      g.beginPath();
      g.roundRect(Math.min(left, W - across), top, across, foot - top, 2.5 * y);
      g.fill();
    });
  };
  useOnLayout([bars, zero, dim, lit, blank], () => {
    const to = of.map((t): Glow =>
        !dim ? { seen: 1, bright: 1 } : lit?.has(t.id) ? { seen: 1, bright: SHINES } : { seen: STEPS_BACK, bright: 1 },
      ),
      was = drawn.current,
      began = performance.now();
    cancelAnimationFrame(frame.current);
    if (was?.of !== of || calm()) return paint(to);
    const from = was.glow;
    if (to.every((t, i) => t.seen === from[i]!.seen && t.bright === from[i]!.bright)) return paint(to);
    const turn = (): void => {
      const left = (1 - Math.min(1, (performance.now() - began) / TURNS_MS)) ** 3,
        between = (a: number, b: number): number => b + (a - b) * left;
      paint(to.map((t, i) => ({ seen: between(from[i]!.seen, t.seen), bright: between(from[i]!.bright, t.bright) })));
      if (left) frame.current = requestAnimationFrame(turn);
    };
    frame.current = requestAnimationFrame(turn);
  });
  const measured = useEffectEvent((e: ResizeObserverEntry) => {
    const el = ink.current,
      box = e.devicePixelContentBoxSize?.[0],
      { width: w, height: h } = e.contentRect;
    if (!el) return;
    size.current = { w, h, W: dots(box?.inlineSize, w), H: dots(box?.blockSize, h) };
    el.width = size.current.W;
    el.height = size.current.H;
    if (drawn.current) paint(drawn.current.glow);
  });
  useEffect(() => {
    const o = new ResizeObserver(([e]) => measured(e!));
    try {
      o.observe(ink.current!, { box: 'device-pixel-content-box' });
    } catch {
      o.observe(ink.current!);
    }
    return () => {
      o.disconnect();
      cancelAnimationFrame(frame.current);
    };
  }, []);
  // On a small window the tallest are taller than their place, and reach out of it as every other block does.
  const over = `max(0px, ${up}px - var(--zero))`,
    under = `max(0px, ${down}px - (100% - var(--zero)))`;
  return (
    <canvas
      ref={ink}
      // Its place may begin within a dot of the screen: its own dots stay sharp there.
      style={{
        position: 'absolute',
        imageRendering: 'pixelated',
        left: 0,
        top: `calc(-1 * ${over})`,
        width: '100%',
        height: `calc(100% + ${over} + ${under})`,
      }}
      onPointerMove={(e) => {
        const at = e.nativeEvent.offsetX / thin(),
          t = of[bars.findIndex((b) => at >= b.from && at < b.to)],
          says = t ? said(t, base(t.market)) : '';
        if (e.currentTarget.title !== says) e.currentTarget.title = says;
      }}
    />
  );
});

const Blocks = memo(function Blocks({ of, k, base }: Placed): JSX.Element {
  const lit = useLamp(shining(of));
  return (
    <span className="a-blocks" style={of.length > 16 ? { gap: 1 } : undefined}>
      {of.map((t) => {
        const v = Number(t.result),
          s = block(v, k);
        return (
          <i
            key={t.id}
            className={`${v >= 0 ? 'up' : 'down'}${lit?.has(t.id) ? ' on' : ''}`}
            title={said(t, base(t.market))}
            style={{ width: s.width }}
          >
            <b style={{ height: s.height }} />
          </i>
        );
      })}
    </span>
  );
});

/** On the clock a trade is never narrower than its coin, and stands this far from the next one. */
const COIN = 17,
  APART = 5;
const onClock = (t: Trade, k: number): number => Math.max(block(Number(t.result), k).width, COIN);
/** Whether all of them can stand on a clock this wide, none on top of another. It stops at the first one too many, however many there are. */
function clockHolds(of: readonly Trade[], k: number, w: number): boolean {
  let end = -APART;
  return of.every((t) => (end += APART + onClock(t, k)) <= w);
}
/** A wide day is a clock from midnight to midnight: every trade stands at the hour it ended, with the coin it was. It is for days that `clockHolds`. */
const Hours = memo(function Hours({
  of,
  k,
  base,
  at,
  w,
}: {
  of: readonly Trade[];
  k: number;
  base(m: string): string;
  at: number;
  w: number;
}): JSX.Element {
  const lit = useLamp(shining(of));
  const set = [...of]
    .sort((a, b) => a.closedAt - b.closedAt)
    .map((t) => {
      const s = block(Number(t.result), k),
        room = onClock(t, k);
      return { t, s, room, x: ((t.closedAt - at) / 864e5) * w - room / 2 };
    });
  let edge = 0;
  for (const p of set) {
    p.x = Math.max(edge, p.x);
    edge = p.x + p.room + APART;
  }
  edge = w;
  for (const p of [...set].reverse()) {
    p.x = Math.max(0, Math.min(p.x, edge - p.room));
    edge = p.x - APART;
  }
  return (
    <span className="a-blocks hours">
      {[6, 12, 18].map((h) => (
        <u key={h} style={{ left: `${(h / 24) * 100}%` }}>
          <small>{h}:00</small>
        </u>
      ))}
      {set.map(({ t, s, room, x }) => {
        const v = Number(t.result);
        return (
          <i
            key={t.id}
            className={`${v >= 0 ? 'up' : 'down'}${lit?.has(t.id) ? ' on' : ''}`}
            title={said(t, base(t.market))}
            style={{ left: x, width: room }}
          >
            <b style={{ height: s.height, left: (room - s.width) / 2, right: (room - s.width) / 2 }} />
            <Face of={base(t.market)} share={t.market.includes(':')} />
          </i>
        );
      })}
    </span>
  );
});

/** In whole dollars, and it says when that is only near the amount. */
export function nearly(of: Dec): string {
  const [whole, cents] = cash(round(of, 0, 'half-up'), true).split('.');
  // six digits and more are read in thousands: beside "Today" there is no room for all of them
  if (whole!.replace(/\D/g, '').length > 5) return `≈${cash(round(mul(of, '0.001', 'half-up'), 0, 'half-up'), true).split('.')[0]}k`;
  return cash(of, true) === `${whole}.${cents}` ? whole! : `≈${whole}`;
}
/** An amount in a room of so many letters: to the cent, else in whole dollars, else in thousands. It never breaks or runs into the next one. */
export function inRoom(of: Dec, letters: number): string {
  const full = cash(of, true),
    whole = nearly(of);
  if (full.length <= letters) return full;
  if (whole.length <= letters || cmp(abs(of), '1000') < 0 || whole.endsWith('k')) return whole;
  const [tenth, none] = [1, 0].map((places) => `≈${cash(round(mul(of, '0.001', 'half-up'), places, 'half-up'), true, places)}k`);
  return tenth!.length <= letters ? tenth! : none!;
}
/** To the cent as long as that has room, and always for whoever comes to it. */
const Amount = ({ of }: { of: Dec }): JSX.Element => <Fits of={cash(of, true)} short={nearly(of)} least={inRoom(of, 7)} />;
const NONE_ENDED: readonly Trade[] = [];
export interface Shown {
  from: number;
  rows: number;
  days: ReadonlyMap<string, Day>;
  trades: ReadonlyMap<string, readonly Trade[]>;
  weeks: ReadonlyMap<string, Day>;
  /** Nothing was traded yet: the weeks run on into the days to come. */ ahead: boolean;
}
export function Days({
  s,
  left,
  checking,
  turn,
  why,
}: {
  s: Shown;
  left: Drawn['untold'];
  checking: boolean;
  /** Why no day has a figure, when that is so. */ why: JSX.Element | null;
  /** To earlier and later weeks, when there are any. */ turn: JSX.Element | null;
}): JSX.Element {
  const plug = usePlug(),
    { look, put } = useRoom(),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    today = keyDay(Date.now()),
    base = useMemo(
      () =>
        (m: string): string =>
          baseOf(plug, m),
      [plug],
    );
  const all = [...s.days.values()],
    tall = (h - 7 * (s.rows - 1)) / s.rows,
    wide = (w - 7 * 7) / 7.86,
    /** A tall day has room to say in words how many it won. */ counts = tall > 150,
    most = Math.max(1, ...all.map((d) => Math.abs(Number(d.booked)))),
    vs = [...s.trades.values()].flat().map((t) => Number(t.result)),
    won = Math.sqrt(Math.max(1, ...vs)),
    lost = Math.sqrt(Math.max(1, ...vs.map((v) => -v)));
  const room = Math.max(12, tall - (counts ? 66 : 42)),
    k = Math.min(room / 1.25 / (won + lost), (wide * 0.22) / Math.max(won, lost)) ** 2,
    zero = `${((won / (won + lost)) * 100).toFixed(1)}%`;
  const missing = useMemo(() => new Set(left.map((t) => keyDay(t.at))), [left]);
  const tally = (d: Day, incomplete: boolean, ended: number): string =>
    ended
      ? `${d.won} of ${ended} won${incomplete ? ' (partial)' : ''}`
      : incomplete
        ? 'trades missing'
        : checking
          ? 'checking…'
          : 'no trade ended';
  const cells: JSX.Element[] = [];
  for (let r = 0; r < s.rows; r++) {
    const mon = plusDays(s.from, r * 7),
      week = s.weeks.get(keyDay(mon));
    let ahead = 0,
      closed = 0,
      incomplete = false;
    for (let c = 0; c < 7; c++) {
      const at = plusDays(mon, c),
        key = keyDay(at),
        d = s.days.get(key),
        partial = missing.has(key),
        of = s.trades.get(key) ?? NONE_ENDED,
        ended = of.length,
        date = new Date(at).getDate(),
        month = date === 1 || (!r && !c) ? ` ${dateWords(at, { month: 'short' })}` : '',
        late = { animationDelay: `${0.05 + (r * 7 + c) * 0.011}s` };
      if (at > Date.now()) {
        if (s.ahead) {
          cells.push(
            <div key={key} className="a-well">
              {date}
              {month}
            </div>,
          );
          continue;
        }
        ahead = 7 - c;
        break;
      }
      closed += ended;
      if (partial) incomplete = true;
      if (!d) {
        cells.push(
          <div key={key} className="a-well">
            {date}
            {month}
          </div>,
        );
        continue;
      }
      const on = look.span?.from === at && look.span.to === plusDays(at, 1),
        v = Number(d.booked);
      cells.push(
        <Pane
          key={key}
          as="div"
          r={8}
          edge={12}
          lift={9}
          dark={v < 0 ? 0.6 : 0.34}
          tint={tintOf(v, most)}
          className={`a-day${key === today ? ' today' : ''}${on ? ' on' : ''}`}
          style={late}
        >
          <button
            type="button"
            data-day={at}
            aria-pressed={on}
            aria-label={`${longDay(at)}, ${cash(d.cents, true)}, ${tally(d, partial, ended)}`}
            onClick={() => put(on ? { span: null, open: null } : { span: daySpan(at), open: null })}
          >
            <span className="a-top">
              <span className="a-date">
                <span>{key === today && wide > 118 ? 'Today' : date}</span>
                {month && !(key === today && wide > 118) ? <span>{month.trim()}</span> : null}
              </span>
              <span className={`a-fig ${tone(d.cents)}`}>{v ? <Amount of={d.cents} /> : '–'}</span>
            </span>
            {wide > 330 && counts && clockHolds(of, k, wide - 24) ? (
              <Hours of={of} k={k} base={base} at={at} w={wide - 24} />
            ) : ended > CROWD ? (
              <span className="a-blocks crowd">
                <Crowd of={of} k={k} base={base} zero={won / (won + lost)} />
              </span>
            ) : (
              <Blocks of={of} k={k} base={base} />
            )}
            {counts && (partial || ended) ? <span className="a-won">{tally(d, partial, ended)}</span> : null}
          </button>
        </Pane>,
      );
    }
    if (ahead)
      cells.push(
        <Ahead
          key={`a${mon}`}
          days={ahead}
          k={k}
          wide={wide}
          up={((tall - 58) * won) / (won + lost)}
          down={((tall - 58) * lost) / (won + lost)}
        />,
      );
    const to = plusDays(mon, 7),
      on = look.span?.from === mon && look.span.to === to;
    cells.push(
      <button
        key={`w${mon}`}
        type="button"
        className={`a-week${on ? ' on' : ''}`}
        disabled={!week}
        aria-pressed={on}
        onClick={() =>
          put(
            on
              ? { span: null, open: null }
              : { span: { from: mon, to, name: `The week from ${dateWords(mon, { day: 'numeric', month: 'long' })}` }, open: null },
          )
        }
      >
        {week ? (
          <>
            <strong className={tone(week.cents)}>
              <Amount of={week.cents} />
            </strong>
            <small>{tally(week, incomplete, closed)}</small>
          </>
        ) : (
          <small>–</small>
        )}
      </button>,
    );
  }
  return (
    <section className="a-cal" aria-label="Day by day">
      <div className="a-names">
        {['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d) => (
          <span key={d}>{d}</span>
        ))}
        <span>{turn ?? 'The week'}</span>
      </div>
      <Shade
        ref={box}
        style={{ gridTemplateRows: `repeat(${s.rows},minmax(0,1fr))`, '--zero': zero } as CSSProperties}
        onKeyDown={(e) => {
          const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key],
            at = Number((e.target as HTMLElement).dataset['day']);
          if (!n || !at) return;
          const to = e.currentTarget.querySelector<HTMLElement>(`[data-day="${plusDays(at, n)}"]`);
          if (to) {
            e.preventDefault();
            e.stopPropagation();
            to.focus();
          }
        }}
      >
        {cells}
      </Shade>
      {why ? <div className="a-why">{why}</div> : null}
    </section>
  );
}
/** Trades side by side, each as large as what it brought and with the amount under it. */
export interface Brought {
  key: string;
  /** Null for those that have no room of their own: `name` says how many they are, and the amount is all of them together. */
  market: string | null;
  name?: string;
  made: Dec;
  /** The whole of it in words. */ says: string;
  press(): void;
}
export function Few({
  of,
  k,
  w,
  low = false,
}: {
  of: readonly Brought[];
  k: number;
  /** The room of one, in px. */ w: number;
  /** There is no room above the line for the words of the others: they stand under it, and their amount is said on hover. */ low?: boolean;
}): JSX.Element {
  const plug = usePlug();
  return (
    <>
      {of.map((p) => {
        const v = Number(p.made),
          s = block(v, k);
        return (
          <button key={p.key} type="button" title={p.says} aria-label={p.says} onClick={p.press}>
            <i className={v >= 0 ? 'up' : 'down'}>
              {p.market === null ? low ? null : <em>{p.name}</em> : <b style={{ width: s.width, height: s.height }} />}
            </i>
            <span>
              {p.market === null ? null : <Face of={baseOf(plug, p.market)} share={p.market.includes(':')} />}
              {p.market === null && low ? <small>{p.name}</small> : <small className={tone(p.made)}>{inRoom(p.made, (w - 24) / 6)}</small>}
            </span>
          </button>
        );
      })}
    </>
  );
}
/** The days that haven't come hold what isn't counted yet: the trades that are still open, on the scale of the days as long as they fit. `up`, `down`: the room above and below the line. */
function Ahead({ days, k: scale, wide, up, down }: { days: number; k: number; wide: number; up: number; down: number }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    all = useKnown(plug.positions) ?? [],
    sum = useKnown(plug.account)?.openProfit,
    room = days * (wide + 7) - 24,
    fits = Math.max(1, Math.floor(room / 64)),
    /** Which of them stand first. The one place for the others turns to the next ones. */
    [turned, turn] = useState(0),
    list = useKept([all], () => largestFirst(all, (p) => p.profit)),
    first = list.length ? turned % list.length : 0,
    cut = cutTo([...list.slice(first), ...list.slice(0, first)], fits, madeInCents),
    rest = cut.others.length,
    k = Math.min(
      scale,
      ...list.map((p) => {
        const v = Number(p.profit);
        return (Math.max(4, v < 0 ? down : up) / 1.25) ** 2 / Math.max(0.01, Math.abs(v));
      }),
    );
  if (!list.length || days < 2) return <div className="a-well" style={{ gridColumn: `span ${days}` }} />;
  return (
    <Pane
      as="div"
      r={8}
      edge={12}
      lift={9}
      className="a-ahead"
      style={{ gridColumn: `span ${days}`, animationDelay: '.46s' }}
      label="Still open"
    >
      <header>
        <span>{days > 2 ? 'Still open, counts on the day it ends' : 'Still open'}</span>
        <span className={`a-fig ${tone(sum)}`}>{cash(sum, true)}</span>
      </header>
      <div className="a-few">
        <Few
          k={k}
          w={room / Math.min(list.length, fits)}
          low={up < 18}
          of={[
            ...cut.shown.map((p) => ({
              key: p.market,
              market: p.market,
              made: madeInCents(p),
              says: `${baseOf(plug, p.market)} ${p.side}, ${cash(madeInCents(p), true)} so far`,
              press: () => open('', coinOf(plug, p.market)),
            })),
            ...(rest
              ? [
                  {
                    key: 'others',
                    market: null,
                    name: `${rest}${cut.shown.length ? ' more' : ''}`,
                    made: cut.made!,
                    says: `${cut.others.map((p) => baseOf(plug, p.market)).join(', ')}: ${cash(cut.made, true)} so far. Show them`,
                    press: () => turn(first + Math.max(1, cut.shown.length)),
                  },
                ]
              : []),
          ]}
        />
      </div>
    </Pane>
  );
}
