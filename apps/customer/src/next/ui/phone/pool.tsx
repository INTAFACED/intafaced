/** What scrolls, with the liquid inside it, and the panes of glass that lie in that liquid. Glass over letters (the dock, a sheet) is drawn by the page itself. */
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import { look, useLook } from '../glass/tone.ts';
import { Liquid, shown, type Glass } from './liquid.ts';

type Look = Pick<Glass, 'r' | 'dark' | 'tint' | 'lift' | 'edge'>;
interface Pool {
  stir(ms?: number): void;
  add(el: HTMLElement, look: Look): () => void;
}
const PoolIs = createContext<Pool>({ stir: () => {}, add: () => () => {} });
export const BehindSheet = createContext(false);

/** So long a new pane comes up, the last of them included. */
const RISES = 1100;
/** Still on its way by the page's own rules, or waiting for its turn. */
const comes = (el: HTMLElement): boolean =>
  !!el.getAnimations?.().some((x) => x.playState === 'running' && x.effect?.getComputedTiming().endTime !== Infinity);
/** `held`: something lies over it, so it rests. `over`: hears where the page stands, for what floats above it. */
export function Pool({
  held,
  name,
  over,
  children,
}: {
  held: boolean;
  /** Which room it is: each has its own place to come back to. */ name: string;
  over(top: number, most: number): void;
  children: ReactNode;
}): JSX.Element {
  const box = useRef<HTMLDivElement>(null),
    page = useRef<HTMLDivElement>(null),
    ink = useRef<HTMLCanvasElement>(null),
    made = useRef<Liquid | null>(null),
    until = useRef(0),
    born = useRef(new WeakMap<HTMLElement, number>()),
    looks = useRef(new Map<HTMLElement, Look & { since: number }>()),
    sizes = useRef<ResizeObserver | null>(null),
    hear = useRef(over),
    heldRef = useRef(held),
    [bare, setBare] = useState<'unavailable' | 'stalled' | null>(null),
    [seen, setSeen] = useState(!held);
  hear.current = over;
  heldRef.current = held;
  useEffect(() => {
    if (!held) setSeen(true);
  }, [held]);
  const pool = useMemo<Pool>(() => {
    const stir = (ms = 700): void => {
      until.current = Math.max(until.current, performance.now() + ms);
      made.current?.touch();
    };
    return {
      stir,
      add: (el, look) => {
        const now = performance.now();
        let since = born.current.get(el);
        if (since === undefined) {
          since = now;
          born.current.set(el, since);
        }
        looks.current.set(el, { ...look, since });
        sizes.current?.observe(el);
        stir(now - since > RISES ? 80 : RISES);
        return () => {
          looks.current.delete(el);
          sizes.current?.unobserve(el);
          made.current?.panes.delete(el);
          made.current?.touch();
        };
      },
    };
  }, []);
  useEffect(() => {
    const view = box.current!,
      long = page.current!,
      seed = new URLSearchParams(location.search).get('t');
    let l: Liquid | null = null,
      still = 0;
    try {
      if (seen && !bare) l = new Liquid(ink.current!, seed ? Number(seed) : null, () => setBare('stalled'));
    } catch {
      setBare('unavailable');
    }
    made.current = shown.liquid = l;
    if (l) {
      l.held = heldRef.current;
      l.tone(look.read());
    }
    // Its sizes are read when they change, never while it scrolls.
    let high = view.clientHeight,
      wide = long.offsetWidth,
      tall = long.offsetHeight,
      most = view.scrollHeight - high;
    const read = (): void => {
        high = view.clientHeight;
        wide = long.offsetWidth;
        tall = long.offsetHeight;
        most = view.scrollHeight - high;
      },
      place = (): void => l?.place(view.scrollTop, high, wide, tall);
    // Where the panes stand is asked while something moves, and once a second for whatever nobody told.
    // Where the start took longer than the time a pane has to come up, or nothing flows that would ask again, it goes on until they stand: otherwise the glass would stay where the last look found it on the way.
    let last = -Infinity,
      more = false;
    if (l)
      l.measure = () => {
        const now = performance.now();
        if (now > until.current && !more && now - last < 1000) return false;
        last = now;
        more = false;
        const at = long.getBoundingClientRect(),
          z = at.width ? long.offsetWidth / at.width : 1;
        for (const [el, { since, ...k }] of looks.current) {
          const b = el.getBoundingClientRect(),
            on = now - since > RISES ? 1 : Number(getComputedStyle(el).getPropertyValue('--on') || 1),
            was = l.panes.get(el),
            next: Glass = { x: (b.x - at.x) * z, y: (b.y - at.y) * z, w: b.width * z, h: b.height * z, on, ...k };
          if (
            !was ||
            Math.abs(was.x - next.x) + Math.abs(was.y - next.y) + Math.abs(was.w - next.w) + Math.abs(was.h - next.h) > 0.05 ||
            was.on !== next.on ||
            was.tint !== next.tint
          ) {
            l.panes.set(el, next);
            l.touch();
            more = true;
          }
        }
        if (now < until.current) return true;
        return (more ||= [...looks.current.keys()].some(comes));
      };
    const scroll = (): void => {
      if (l) {
        l.flying = true;
        clearTimeout(still);
        still = window.setTimeout(() => {
          l.flying = false;
          l.wake();
        }, 150);
      }
      shown.scroll = view.scrollTop;
      shown.tell();
      place();
      hear.current(view.scrollTop, most);
    };
    const o = new ResizeObserver(() => {
      read();
      place();
      pool.stir(450);
    });
    sizes.current = o;
    o.observe(view);
    o.observe(long);
    for (const el of looks.current.keys()) o.observe(el);
    place();
    const spot = (e: PointerEvent): [number, number] => {
        const r = long.getBoundingClientRect();
        return [e.clientX - r.left, e.clientY - r.top];
      },
      down = (e: PointerEvent): void => {
        l?.press(...spot(e));
      },
      move = (e: PointerEvent): void => l?.move(...spot(e)),
      up = (): void => {
        l?.lift();
      };
    view.addEventListener('scroll', scroll, { passive: true });
    view.addEventListener('pointerdown', down, { passive: true });
    view.addEventListener('pointermove', move, { passive: true });
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
    return () => {
      clearTimeout(still);
      o.disconnect();
      sizes.current = null;
      view.removeEventListener('scroll', scroll);
      view.removeEventListener('pointerdown', down);
      view.removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
      l?.close();
      made.current = shown.liquid = null;
    };
  }, [pool, bare, seen]);
  useEffect(
    () =>
      look.watch(() => {
        made.current?.tone(look.read());
        pool.stir(200);
      }),
    [pool],
  );
  useEffect(() => {
    if (made.current) {
      made.current.held = held;
      made.current.wake();
    }
  }, [held]);
  // Every room comes back where it was left.
  const places = useRef(new Map<string, number>()),
    room = useRef(name);
  if (room.current !== name && box.current) {
    places.current.set(room.current, box.current.scrollTop);
  }
  useLayoutEffect(() => {
    if (room.current === name) return;
    room.current = name;
    box.current!.scrollTop = places.current.get(name) ?? 0;
    hear.current(box.current!.scrollTop, box.current!.scrollHeight - box.current!.clientHeight);
  }, [name]);
  return (
    <PoolIs.Provider value={pool}>
      <div className="room" ref={box} data-room={name}>
        <div className={`page${bare || !seen ? ' bare' : ''}`} ref={page} data-stalled={bare === 'stalled' || undefined}>
          <canvas ref={ink} className="pool" aria-hidden />
          <BehindSheet.Provider value={held}>{children}</BehindSheet.Provider>
        </div>
      </div>
    </PoolIs.Provider>
  );
}

const NONE = [0, 0, 0, 0] as const;
interface PaneProps extends Partial<Look> {
  /** It carries the tone's own colour, because something needs the person. */ needs?: boolean;
  as?: 'section' | 'div' | 'button';
  className?: string;
  style?: CSSProperties;
  label?: string;
  press?: () => void;
  children?: ReactNode;
}
export function Pane({
  as: As = 'section',
  className = '',
  style,
  label,
  press,
  children,
  needs,
  r = 9,
  dark = 0.42,
  tint,
  lift = 16,
  edge = 15,
}: PaneProps): JSX.Element {
  const el = useRef<HTMLElement>(null),
    pool = useContext(PoolIs),
    l = useLook(),
    R = Math.min(r, As === 'button' ? 7.5 : 8.5) * l.k,
    own = needs ? l.needs : (tint ?? NONE);
  useLayoutEffect(() => pool.add(el.current!, { r: R, dark, tint: own, lift, edge }), [pool, R, dark, own, lift, edge]);
  return (
    <As
      ref={el as never}
      className={`pane ${className}`}
      style={{ borderRadius: R, ...style }}
      aria-label={label}
      {...(As === 'button' ? { type: 'button' as const, onClick: press } : {})}
    >
      {children}
    </As>
  );
}
