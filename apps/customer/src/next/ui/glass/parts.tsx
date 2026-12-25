/** The small pieces of the glass: a switch whose lens flows to what is chosen, a drawn line, a trade on its way from stop to target. */
import { coverOf, several, shareCovered } from '../../base/cover.ts';
import { toPixel } from '../../base/dec.ts';
import { memo, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import { usePart } from '../../base/use-live.ts';
import type { Dec, MarketId, Position } from '../../plug.ts';
import { Sign, priced, useMarket, usePlug } from '../columns/kit.tsx';
import { useAt } from '../columns/times.tsx';
import type { TradeThen } from './would.ts';

const fitsCallbacks = new WeakMap<Element, () => void>();
let sharedFitsObserver: ResizeObserver | null = null;
function watchFits(el: Element, cb: () => void): () => void {
  if (!sharedFitsObserver) {
    sharedFitsObserver = new ResizeObserver((entries) => {
      for (const entry of entries) fitsCallbacks.get(entry.target)?.();
    });
  }
  fitsCallbacks.set(el, cb);
  sharedFitsObserver.observe(el);
  return () => {
    fitsCallbacks.delete(el);
    sharedFitsObserver?.unobserve(el);
  };
}

/**
 * Words with a short form for where the whole ones have no room: a name cut in the middle says neither. The place has a width of its own (`flex: 1`),
 * and the whole words stay in it unseen, so that they are measured, and read out, all the same.
 */
export function Fits({ of, short }: { of: string; short: string }): JSX.Element {
  const box = useRef<HTMLSpanElement>(null),
    same = of === short,
    [tight, put] = useState(false);
  useLayoutEffect(() => {
    if (same) {
      put(false);
      return;
    }
    const el = box.current!;
    const child = el.firstElementChild as HTMLElement;
    const read = (): void => put(child.offsetWidth > el.clientWidth);
    read();
    const stopBox = watchFits(el, read);
    const stopChild = watchFits(child, read);
    return () => {
      stopBox();
      stopChild();
    };
  }, [same]);
  return (
    <span className={`fits${!same && tight ? ' tight' : ''}`} ref={box} title={!same && tight ? of : undefined}>
      <span>{of}</span>
      {!same && tight ? <span aria-hidden>{short}</span> : null}
    </span>
  );
}

/** One of a few. The plate under it slides to what is chosen, to a fraction of a pixel. The mouse chooses as it goes down; a thumb, which may be scrolling, as it lifts. */
export function Lens<T extends string>({
  of,
  on,
  set,
  near,
  label,
  tall,
}: {
  of: readonly (readonly [T, ReactNode])[];
  on: T | null;
  set(v: T): void;
  near?(v: T): void;
  label: string;
  tall?: boolean;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null),
    [at, put] = useState<{ x: number; y: number; w: number; h: number } | null>(null),
    was = useRef<number | null>(null),
    took = useRef<T | null>(null);
  useLayoutEffect(() => {
    const read = (): void => {
      const b = box.current!,
        el = b.querySelector<HTMLElement>('[aria-selected=true]'),
        B = b.getBoundingClientRect(),
        k = B.width / (parseFloat(getComputedStyle(b).width) || B.width) || 1,
        r = el?.getBoundingClientRect();
      put(r ? { x: (r.x - B.x) / k, y: (r.y - B.y) / k, w: r.width / k, h: r.height / k } : null);
    };
    read();
    const o = new ResizeObserver(read);
    o.observe(box.current!);
    return () => o.disconnect();
  }, [on, of.length]);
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

/** The way a price went. `fill`: with a soft ground under it. While only a few points are known it draws nothing: three points joined up would look like a market that never moved. Each stands at its own time. */
export const Way = memo(function Way({
  path,
  w = 64,
  h = 20,
  fill,
  tone,
}: {
  path: readonly { t?: number; v: number }[] | undefined;
  w?: number;
  h?: number;
  fill?: boolean;
  tone?: 'up' | 'down' | '';
}): JSX.Element {
  if (!path || path.length < 8) return <svg className="way" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" />;
  const step = Math.max(1, Math.floor(path.length / (w * 0.9))),
    p = path.filter((_, i) => i % step === 0 || i === path.length - 1),
    vs = p.map((x) => x.v),
    lo = Math.min(...vs),
    hi = Math.max(...vs),
    y = (v: number): number => 1.5 + (1 - (v - lo) / (hi - lo || 1)) * (h - 3),
    t0 = p[0]!.t,
    long = t0 === undefined ? 0 : p.at(-1)!.t! - t0,
    d = p
      .map((x, i) => `${i ? 'L' : 'M'}${((long ? (x.t! - t0!) / long : i / (p.length - 1)) * w).toFixed(1)} ${y(x.v).toFixed(1)}`)
      .join('');
  return (
    <svg className={`way ${tone ?? (p.at(-1)!.v >= p[0]!.v ? 'up' : 'down')}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      {fill ? <path className="under" d={`${d}L${w} ${h}L0 ${h}Z`} /> : null}
      <path className="over" d={d} vectorEffect="non-scaling-stroke" />
    </svg>
  );
});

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
  const part = c.is === 'part' ? `part ${shareCovered(c, p.size)}` : c.is === 'late' ? 'part Late,' : c.is === 'fired' ? 'fired' : '';
  return [part, p.guardsRead ?? 'unknown', several(p) ? 'split' : ''].join(':');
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
    [state = '', freshness, split] = read.split(':'),
    unsure = k.is === 'old' || freshness === 'unknown' || freshness === 'old',
    reach = Math.max(S ? Math.abs(now - S) : 0, T ? Math.abs(T - now) : 0, Math.abs(now - e) * 1.25, now * 0.02);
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
    <span className={`track${then || projected ? ' moved' : ''}${away ? ' away' : ''}`} title={`In at ${priced(m, entry)}`}>
      <i className={`rail${S && !part && !unsure ? '' : ' open-l'}${T ? '' : ' open-r'}`} />
      <i className={`run ${win ? 'up' : 'down'}`} style={{ left: `${Math.min(x, xe)}%`, width: `${Math.abs(x - xe)}%` }} />
      <i className="in" style={{ left: `${xe}%` }} />
      <i className="bead" style={{ left: `${x}%` }} />
      {unsure && !S && !T ? (
        // neither is known yet, and the engine goes on asking: one line for both
        <small className="both">Checking exits</small>
      ) : (
        <>
          {/* A dash, not "not known": both ends have to fit into the narrow line of a phone. */}
          <small className={S && !part && !unsure ? '' : 'warn'}>
            {unsure && !would
              ? S && (k.is === 'old' || freshness === 'old')
                ? `${priced(m, stop)}, not checked`
                : 'Stop –'
              : S
                ? `${part ? `${part} ` : ''}${split ? 'first at ' : part ? 'at ' : ''}${priced(m, stop)}`
                : unsure
                  ? 'Stop –'
                  : state === 'fired'
                    ? 'Stop fired'
                    : 'No stop'}
          </small>
          <small>{T ? priced(m, target) : unsure ? 'Target –' : 'No target'}</small>
        </>
      )}
    </span>
  );
});

export const Title = ({ children, more, press }: { children: ReactNode; more?: ReactNode; press?: () => void }): JSX.Element => (
  <header className="title">
    {press ? (
      <h2>
        <button type="button" onClick={press}>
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
