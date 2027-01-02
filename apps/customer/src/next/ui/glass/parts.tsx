/** The small pieces of the glass: a switch whose lens flows to what is chosen, a drawn line, a trade on its way from stop to target. */
import { coverOf, several, shareCovered } from '../../base/cover.ts';
import { targetFiredSays } from '../../base/fired.ts';
import { noStopStatus, stopCap } from '../../base/stop-words.ts';
import { toPixel } from '../../base/dec.ts';
import { memo, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { afterNextPicture } from '../../base/free.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec, MarketId, Position } from '../../plug.ts';
import { Sign, useMarket, usePlug } from '../columns/kit.tsx';
import { many, priced } from '../columns/figure.ts';
import { useAt } from '../columns/times.tsx';
import type { TradeThen } from './would.ts';

type Read = () => (() => void) | undefined;
const rooms = new WeakMap<Window, { reads: Map<Element, Read>; o: ResizeObserver }>();
/**
 * Asks for sizes once the page is laid out and before it is painted, where they cost no layout of their own. Whatever a window has to ask in one picture
 * is asked first and drawn after that, all at once: a switch that drew itself before the next one asked had the page laid out again for each of them.
 */
function measured(els: Iterable<Element>, read: Read): () => void {
  const mine = [...els],
    own = mine[0]!.ownerDocument.defaultView ?? window;
  let room = rooms.get(own);
  if (!room) {
    const reads = new Map<Element, Read>(),
      o = new own.ResizeObserver((told) => {
        const due = new Set(told.map((e) => reads.get(e.target))),
          draws = [...due].flatMap((ask) => ask?.() ?? []);
        if (draws.length) flushSync(() => draws.forEach((draw) => draw()));
      });
    rooms.set(own, (room = { reads, o }));
  }
  const { reads, o } = room;
  for (const el of mine) {
    reads.set(el, read);
    // Its outer edge: a button that only gets another padding keeps the size of its words, and the plate has to follow all the same.
    o.observe(el, { box: 'border-box' });
  }
  return () => {
    for (const el of mine) {
      reads.delete(el);
      o.unobserve(el);
    }
    if (reads.size) return;
    o.disconnect();
    if (rooms.get(own)?.o === o) rooms.delete(own);
  };
}

/**
 * Words with a short form for where the whole ones have no room: a name cut in the middle says neither. The place has a width of its own (`flex: 1`),
 * and the whole words stay in it unseen, so that they are measured, and read out, all the same.
 */
export function Fits({
  of,
  short,
  least,
}: {
  of: string;
  short: string;
  /** Where even the short form has no room: an amount that is cut reads like another amount. */ least?: string;
}): JSX.Element {
  const box = useRef<HTMLSpanElement>(null),
    same = of === short,
    /** 0: whole. 1: the short form. 2: the least. */ [tight, put] = useState<0 | 1 | 2>(0),
    shorter = least !== undefined && least !== short;
  const lies = useRef(tight),
    some = !same && tight > 0;
  useLayoutEffect(() => {
    if (same) {
      put((lies.current = 0));
      return;
    }
    const el = box.current!;
    const read = (): (() => void) | undefined => {
      const [whole, second] = el.querySelectorAll<HTMLElement>(':scope > span'),
        to = whole!.offsetWidth <= el.clientWidth ? 0 : shorter && second && second.offsetWidth > el.clientWidth ? 2 : 1;
      return to === lies.current ? undefined : () => put((lies.current = to));
    };
    // The short form has just come and the page may be painted next: whether it is cut too can't wait for the observer.
    if (some && shorter) read()?.();
    return measured([el, ...[...el.children].slice(0, 2)], read);
  }, [same, shorter, some]);
  return (
    <span className={`fits${!same && tight ? ' tight' : ''}`} ref={box} title={!same && tight ? of : undefined}>
      <span>{of}</span>
      {!same && tight ? (
        <span aria-hidden className={tight === 2 ? 'gone' : undefined}>
          {short}
        </span>
      ) : null}
      {!same && tight === 2 ? <span aria-hidden>{least}</span> : null}
    </span>
  );
}

/** One of a few. The plate under it slides to what is chosen, to a fraction of a pixel. The mouse chooses as it goes down; a thumb, which may be scrolling, as it lifts. */
export function Lens<T extends string>({
  of,
  on: stands,
  set: choose,
  near,
  label,
  tall,
  heavy,
  rooms,
}: {
  of: readonly (readonly [T, ReactNode])[];
  on: T | null;
  set(v: T): void;
  /** What it chooses takes a moment to be drawn, like a whole room: the plate goes first, so that the press is answered at once. */ heavy?: boolean;
  near?(v: T): void;
  label: string;
  tall?: boolean;
  /** Each of them is a room (`base/opens.ts`). */ rooms?: boolean;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null),
    [at, put] = useState<{ x: number; y: number; w: number; h: number } | null>(null),
    /** What was put last. */ lies = useRef(at),
    was = useRef<number | null>(null),
    took = useRef<T | null>(null),
    [soon, say] = useState<T | null>(null),
    on = soon ?? stands,
    last = useRef(choose),
    turn = useRef(0);
  last.current = choose;
  const set = (k: T): void => {
    if (!heavy) return choose(k);
    const mine = ++turn.current;
    say(k);
    afterNextPicture(() => {
      // somebody was quicker and is already on their way to the next one
      if (turn.current !== mine) return;
      say(null);
      last.current(k);
    });
  };
  const names = of.map(([k]) => k).join('\n');
  // The observer is told once by itself, after the page was laid out and before it is painted: asked there, the place costs no layout of its own, and the plate lies right in that very picture. Each choice is watched too: other words, or letters that came late, move the plate in a switch that stays as wide as it was.
  useLayoutEffect(() => {
    const b = box.current!;
    return measured([b, ...b.querySelectorAll('[role=tab]')], () => {
      const el = b.querySelector<HTMLElement>('[aria-selected=true]'),
        B = b.getBoundingClientRect(),
        k = B.width / (parseFloat(getComputedStyle(b).width) || B.width) || 1,
        r = el?.getBoundingClientRect(),
        to = r ? { x: (r.x - B.x) / k, y: (r.y - B.y) / k, w: r.width / k, h: r.height / k } : null,
        is = lies.current;
      if (is === to || (is && to && is.x === to.x && is.y === to.y && is.w === to.w && is.h === to.h)) return undefined;
      return () => put((lies.current = to));
    });
  }, [on, names]);
  const first = was.current === null;
  if (at) was.current = 1;
  return (
    <div className={`lens${tall ? ' tall' : ''}`} role="tablist" aria-label={label} data-on={on ?? undefined} ref={box}>
      {at ? (
        <i className={first ? 'still' : ''} style={{ transform: `translate(${at.x}px,${at.y}px)`, width: at.w, height: at.h }} />
      ) : null}
      {of.map(([k, w]) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={k === on}
          data-goes={rooms && k !== on ? k : undefined}
          onPointerEnter={near ? () => near(k) : undefined}
          onFocus={near ? () => near(k) : undefined}
          onMouseDown={(e) => {
            took.current = null;
            if (
              e.button ||
              k === on ||
              (e.nativeEvent as MouseEvent & { sourceCapabilities?: { firesTouchEvents?: boolean } }).sourceCapabilities?.firesTouchEvents
            )
              return;
            e.preventDefault();
            took.current = k;
            set(k);
          }}
          onClick={() => {
            if (took.current !== k) set(k);
            took.current = null;
          }}
        >
          {w}
        </button>
      ))}
    </div>
  );
}

/** Whether the bead would stand at the same place, to a quarter of a percent of its way: then it needn't be moved. It takes its time to get there, so every tiny step kept the whole page moving. */
function alike(a: string, b: string): boolean {
  if (a === b) return true;
  const x = a.split('|'),
    y = b.split('|');
  if (x.length < 7 || y.length < 7 || x.some((v, i) => i !== 2 && v !== y[i])) return false;
  const e = Number(y[1]),
    was = Number(x[2]),
    now = Number(y[2]),
    S = Number(y[3]) || null,
    T = Number(y[4]) || null,
    far =
      S && T ? Math.abs(T - S) : Math.max(S ? Math.abs(now - S) : 0, T ? Math.abs(T - now) : 0, Math.abs(now - e) * 1.25, now * 0.02) * 2;
  return Math.abs(now - was) < far * 0.0025 && now > e === was > e;
}
/** What the left end says of it: how its stops were read, and "part 6%" where they close only that much. */
function saidOf(p: Position): string {
  const c = coverOf(p);
  const part =
    c.is === 'part'
      ? `part ${shareCovered(c, p.size)}`
      : c.is === 'late'
        ? 'part Late,'
        : c.is === 'unsure'
          ? `part ${c.why === 'server' ? 'Server' : 'Unsure'},`
          : c.is === 'fired'
            ? 'fired'
            : '';
  return [part, p.guardsRead ?? 'unknown', several(p) ? 'split' : '', p.targetFired ? many(p.targetFired.left, 8) : ''].join(':');
}
/** A trade between the two prices that end it. The bead is the price of now, or of the moment the line stands at; the notch is where they got in. */
export const Track = memo(function Track({
  id,
  would,
  projected,
}: {
  projected?: Dec | undefined;
  id: MarketId;
  /** After what is typed at the top: other ends, or a trade that isn't there yet. */ would?: TradeThen;
}): JSX.Element | null {
  const held = useRef(''),
    plug = usePlug(),
    m = useMarket(id),
    k = usePart(plug.positions, (all) => {
      const p = all.find((x) => x.market === id),
        next = p ? [p.side, p.entry, p.mark, p.stop?.trigger ?? '', p.target?.trigger ?? '', saidOf(p), p.size].join('|') : '';
      return alike(held.current, next) ? held.current : (held.current = next);
    });
  const then = useAt((t) => {
    const w = t.trade(id);
    return w.made === null ? `|${w.end ?? ''}` : `${w.made}|${w.end ?? ''}`;
  });
  const fresh = usePart(plug.quote(id), (q) => q.mark),
    px = would?.fresh && 'value' in fresh ? fresh.value : null,
    now_ = 'value' in k ? k.value : '',
    p_ = now_.split('|'),
    s = would?.fresh
      ? px
        ? [would.side, px, px, would.stop ?? '', would.target ?? '', '', would.size].join('|')
        : ''
      : would && now_
        ? [
            would.side,
            p_[1],
            p_[2],
            would.stop ?? '',
            would.target ?? '',
            // a stop that is typed is for all of it
            p_[5]?.startsWith('part') && (would.stop !== p_[3] || would.size !== p_[6]) ? 'known' : p_[5],
            p_[6],
          ].join('|')
        : now_;
  if (!s) return null;
  const [side, entry, mark, stop, target, read, size] = s.split('|') as [Position['side'], Dec, Dec, Dec, Dec, string, Dec];
  const up = side === 'long' ? 1 : -1,
    now = toPixel(mark),
    e = Number(entry),
    S = Number(stop) || null,
    T = Number(target) || null,
    [state = '', freshness, split, filling] = read.split(':'),
    // an account that somebody only looks at was read once: its exits are that reading's, however old the prices are, and nothing asks for them again
    readOnce = plug.mode === 'watching',
    aged = k.is === 'old' && !readOnce,
    unsure = aged || freshness === 'unknown' || freshness === 'old',
    reach = Math.max(S ? Math.abs(now - S) : 0, T ? Math.abs(T - now) : 0, Math.abs(now - e) * 1.25, now * 0.02);
  /** What a take profit that fired still has to close. A target somebody types in its place is told instead. */
  const fills = unsure || (would && T) ? '' : filling;
  /** Its stop closes only this much of it, or comes after the liquidation. */
  const part = state.startsWith('part ') ? state.slice(5) : '';
  const a = S ?? now - up * reach,
    b = T ?? now + up * reach,
    at = (v: number): number => Math.max(0, Math.min(100, ((v - a) / (b - a || 1)) * 100)),
    was = then?.split('|'),
    away = was?.[1] === 'not open',
    price = projected ? toPixel(projected) : was?.[0] ? e + (Number(was[0]) / toPixel(size)) * up : now,
    win = (price - e) * up >= 0,
    x = at(price),
    xe = at(e);
  return (
    <span className={`track${then || projected ? ' moved' : ''}${away ? ' away' : ''}`} title={`Entry price ${priced(m, entry)}`}>
      <i className={`rail${S && !part && !unsure ? '' : ' open-l'}${T ? '' : ' open-r'}`} />
      <i className={`run ${win ? 'up' : 'down'}`} style={{ left: `${Math.min(x, xe)}%`, width: `${Math.abs(x - xe)}%` }} />
      <i className="in" style={{ left: `${xe}%` }} />
      <i className="bead" style={{ left: `${x}%` }} />
      {unsure && !S && !T ? (
        // neither is known: one line for both, short enough for the narrowest row. Of their own account the engine goes on asking.
        <small className="both">{readOnce ? 'Exits not read' : 'Checking exits'}</small>
      ) : (
        <>
          {/* A dash, not "not known": both ends have to fit into the narrow line of a phone. */}
          <small className={S && !part && !unsure ? '' : 'warn'}>
            {unsure && !would
              ? S && (aged || freshness === 'old')
                ? `${priced(m, stop)}, not checked`
                : `${stopCap(side)} –`
              : S
                ? `${part ? `${part} ` : ''}${split ? 'first at ' : part ? 'at ' : ''}${priced(m, stop)}`
                : unsure
                  ? `${stopCap(side)} –`
                  : state === 'fired'
                    ? `${stopCap(side)} fired`
                    : noStopStatus(side)}
          </small>
          <small className={fills ? 'filling' : T || unsure ? undefined : 'none'}>
            {fills ? targetFiredSays(fills) : T ? priced(m, target) : unsure ? 'Take profit –' : 'No take profit'}
          </small>
        </>
      )}
    </span>
  );
});

export const Title = ({
  children,
  more,
  press,
  opens,
}: {
  children: ReactNode;
  more?: ReactNode;
  press?: (() => void) | undefined;
  /** `base/opens.ts` */ opens?: string;
}): JSX.Element => (
  <header className="title">
    {press ? (
      <h2>
        <button type="button" data-goes={opens} onClick={press}>
          {children}
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M6 3.5 10.5 8 6 12.500" />
          </svg>
        </button>
      </h2>
    ) : (
      <h2>{children}</h2>
    )}
    {more ? <span>{more}</span> : null}
  </header>
);

export const Dot = ({ name }: { name: string }): JSX.Element => (
  <i className="m-dot">{name.startsWith('0x') ? <Sign of="person" /> : name.slice(0, 1).toUpperCase()}</i>
);
