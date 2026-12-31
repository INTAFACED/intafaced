/** The liquid behind the page, and the two kinds of glass on it: a pane that lies in the liquid, and a sheet that floats above the page. */
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import { onBlank } from '../../base/blank.ts';
import { Ghost } from './ghost.ts';
import { startLiquid, type Liquid, type Pane as Drawn } from './liquid.ts';
import { look, useLook } from './tone.ts';

interface Pool {
  liquid: Liquid | null;
  /** Something moves: the panes are measured at every picture for that long. */ stir(ms?: number): void;
  add(el: HTMLElement, look: Look): () => void;
}
interface Look {
  r: number;
  dark: number;
  tint: readonly [number, number, number, number];
  lift: number;
  edge: number;
}
const PoolIs = createContext<Pool>({ liquid: null, stir: () => {}, add: () => () => {} });
export const usePool = (): Pool => useContext(PoolIs);

/** The liquid that stands on the page, for glass that lies on a room without being a part of it: the door, and the card with the wallets. */
let stands: Pool | null = null;
const hear = new Set<() => void>();
function stand(pool: Pool | null): void {
  stands = pool;
  for (const f of hear) f();
}
const watchStanding = (f: () => void): (() => void) => {
  hear.add(f);
  return () => void hear.delete(f);
};
export const useStanding = (): Pool | null => useSyncExternalStore(watchStanding, () => stands);

/** What shows of a pane in a column that scrolls (`data-rolls`): its glass ends where its letters do. */
function shown(el: HTMLElement, b: DOMRect): { y: number; h: number } {
  let top = b.top,
    foot = b.bottom;
  for (let roll = el.closest('[data-rolls]'); roll; roll = roll.parentElement?.closest('[data-rolls]') ?? null) {
    const r = roll.getBoundingClientRect();
    if (!r.width) continue; // on this screen it is no box of its own
    top = Math.max(top, r.top);
    foot = Math.min(foot, r.bottom);
  }
  return { y: top, h: Math.max(0, foot - top) };
}

/** So long a new pane comes up, the last of them included. */
const RISES = 1000;
/** `long`: the canvas is as tall as what scrolls in it, so glass and letters move as one. */
export function Pool({ calm = 0, long, children }: { calm?: number; long?: boolean; children: ReactNode }): JSX.Element {
  const ink = useRef<HTMLCanvasElement>(null),
    made = useRef<Liquid | null>(null),
    sizes = useRef<ResizeObserver | null>(null),
    until = useRef(0),
    stirred = useRef(true),
    looks = useRef(new Map<HTMLElement, Look & { since: number }>()),
    calmNow = useRef(calm),
    [bare, setBare] = useState(false);
  const pool = useMemo<Pool>(() => {
    const stir = (ms = 700): void => {
      until.current = Math.max(until.current, performance.now() + ms);
      stirred.current = true;
      made.current?.wake();
    };
    return {
      get liquid() {
        return made.current;
      },
      stir,
      add: (el, look) => {
        looks.current.set(el, { ...look, since: looks.current.get(el)?.since ?? performance.now() });
        sizes.current?.observe(el);
        stir(RISES);
        return () => {
          looks.current.delete(el);
          sizes.current?.unobserve(el);
          made.current?.panes.delete(el);
          made.current?.touch();
        };
      },
    };
  }, []);
  const flow = useEffectEvent((l: Liquid): ((keep: boolean) => void) => {
    made.current = l;
    l.calm = calmNow.current;
    stand(pool);
    l.tone(look.read());
    const seed = new URLSearchParams(location.search).get('t');
    if (seed) l.seed = Number(seed);
    const read = (): void => {
      // A queued frame can run after navigation detaches the canvas, before effect cleanup.
      const canvas = ink.current;
      if (!canvas) return;
      const at = canvas.getBoundingClientRect(),
        z = at.width ? canvas.clientWidth / at.width : 1,
        now = performance.now();
      // How far a pane has come up is asked only while it comes up: that question costs more than where it stands.
      for (const [el, { since, ...k }] of looks.current) {
        const b = el.getBoundingClientRect(),
          seen = shown(el, b),
          on = now - since > RISES ? 1 : Number(getComputedStyle(el).getPropertyValue('--on') || 1);
        const was = l.panes.get(el),
          next: Drawn = { x: (b.x - at.x) * z, y: (seen.y - at.y) * z, w: b.width * z, h: seen.h * z, on, ...k };
        if (
          !was ||
          was.x !== next.x ||
          was.y !== next.y ||
          was.w !== next.w ||
          was.h !== next.h ||
          was.on !== next.on ||
          was.tint !== next.tint ||
          was.r !== next.r ||
          was.dark !== next.dark
        ) {
          l.panes.set(el, next);
          l.touch();
        }
      }
    };
    // A list fades out at its foot only while something lies below it: the fade is a layer of its own, drawn again with every picture of the liquid.
    const cut = (el: Element): void => {
        const more = el.scrollHeight - el.clientHeight - el.scrollTop > 11;
        if (more !== el.hasAttribute('data-cut')) el.toggleAttribute('data-cut', more);
      },
      cuts = (): void => {
        const changes: [Element, boolean][] = [];
        for (const el of looks.current.keys()) {
          for (const x of el.getElementsByClassName('list')) {
            const more = x.scrollHeight - x.clientHeight - x.scrollTop > 11;
            if (more !== x.hasAttribute('data-cut')) changes.push([x, more]);
          }
        }
        for (const [x, more] of changes) x.toggleAttribute('data-cut', more);
      };
    let last = 0,
      slow = 0;
    l.measure = () => {
      const now = performance.now(),
        moves = now < until.current;
      // Match Liquid's ~30fps cadence while panes rise instead of running getBoundingClientRect/getComputedStyle at 60–120fps.
      if (!stirred.current && now - last < (moves ? 33 : 1000)) return moves;
      stirred.current = false;
      last = now;
      read();
      if (!moves || now - slow > 250) {
        slow = now;
        cuts();
      }
      return moves;
    };
    // While the hand scrolls, types or drags, the liquid stands still: the machine belongs to the hand.
    const wheel = (): void => l.rest(260),
      scroll = (e: Event): void => {
        l.rest(260);
        if (!(e.target instanceof Element)) return;
        if (e.target.classList.contains('list')) cut(e.target);
        // The panes themselves move: their glass goes with them.
        if (e.target.hasAttribute('data-rolls')) pool.stir(120);
      },
      key = (e: KeyboardEvent): void => {
        if (e.target instanceof HTMLInputElement) l.rest(420);
      },
      drag = (e: PointerEvent): void => {
        if (e.buttons) l.rest(260);
      };
    const quiet = { capture: true, passive: true } as const;
    document.addEventListener('wheel', wheel, quiet);
    document.addEventListener('scroll', scroll, quiet);
    document.addEventListener('keydown', key, quiet);
    document.addEventListener('pointermove', drag, quiet);
    const o = new ResizeObserver(() => pool.stir(500));
    o.observe(document.documentElement);
    if (ink.current!.parentElement) o.observe(ink.current!.parentElement);
    // One card that grows moves the ones below it, so the glass follows in the same moment.
    const each = (sizes.current = new ResizeObserver(() => pool.stir(120)));
    for (const el of looks.current.keys()) each.observe(el);
    pool.stir(120);
    return (keep: boolean) => {
      document.removeEventListener('wheel', wheel, quiet);
      document.removeEventListener('scroll', scroll, quiet);
      document.removeEventListener('keydown', key, quiet);
      document.removeEventListener('pointermove', drag, quiet);
      o.disconnect();
      each.disconnect();
      sizes.current = null;
      const canvas = l.canvas;
      if (keep) {
        l.pause();
        // Free the WebGL context immediately if this was a true unmount rather than an <Activity mode="hidden"> hide.
        queueMicrotask(() => {
          if (!canvas.isConnected) l.close();
        });
      } else {
        l.close();
      }
      made.current = null;
      if (stands === pool) stand(null);
    };
  });
  useEffect(() => {
    let end: ((keep: boolean) => void) | null = null;
    const gone = (keep = false): void => {
        end?.(keep);
        end = null;
      },
      stop = startLiquid(ink.current!, {
        begin: (l) => {
          setBare(false);
          end = flow(l);
        },
        // Until it is back the panes have a plain ground, as where no liquid can be drawn.
        gone: () => {
          gone(false);
          setBare(true);
        },
        fail: () => setBare(true),
      });
    return () => {
      stop();
      gone(true);
    };
  }, [pool]);
  useEffect(
    () =>
      look.watch(() => {
        made.current?.tone(look.read());
        pool.stir(200);
      }),
    [pool],
  );
  useEffect(() => {
    calmNow.current = calm;
    if (made.current) {
      made.current.calm = calm;
      made.current.touch();
    }
  }, [calm]);
  return (
    <PoolIs.Provider value={pool}>
      <canvas ref={ink} className={`pool${long ? ' long' : ''}${bare ? ' bare' : ''}`} data-calm={calm} aria-hidden />
      {bare ? <div className="ground" aria-hidden /> : null}
      {children}
    </PoolIs.Provider>
  );
}

const NONE = [0, 0, 0, 0] as const;
/** `needs`: this glass carries the tone's own colour, because something needs the person. */
interface PaneProps extends Partial<Look> {
  needs?: boolean;
  as?: 'section' | 'nav' | 'div' | 'header';
  className?: string;
  style?: CSSProperties;
  label?: string;
  children?: ReactNode;
}
export function Pane({
  as: As = 'section',
  className = '',
  style,
  label,
  children,
  needs,
  r = 10,
  dark = 0.36,
  tint,
  lift = 20,
  edge = 17,
}: PaneProps): JSX.Element {
  const el = useRef<HTMLElement>(null),
    pool = usePool(),
    l = useLook(),
    R = r * l.k,
    own = needs ? l.needs : (tint ?? NONE);
  useLayoutEffect(() => pool.add(el.current!, { r: R, dark, tint: own, lift, edge }), [pool, R, dark, own, lift, edge]);
  return (
    <As ref={el as never} className={`pane ${className}`} style={{ borderRadius: R, ...style }} aria-label={label}>
      {children}
    </As>
  );
}

/** Glass over letters. Its ground is a small picture of what lies under it (ghost.ts); a browser that can't draw one, or has no liquid, frosts by itself. */
const draws = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;
const OWN: CSSProperties = { backdropFilter: 'none', isolation: 'isolate' };
export function useLens<E extends HTMLElement>(
  corner: number,
  edge = 22,
  bend = 46,
  /** The liquid it looks at where it isn't a part of that room. Null: none stands there yet, and it frosts until one does. */
  over?: Pool | null,
): { ref: React.RefObject<E | null>; filter: JSX.Element | null; style: CSSProperties } {
  const ref = useRef<E>(null),
    k = useLook().k,
    inside = usePool(),
    pool = over === undefined ? inside : over,
    own = draws && !!pool?.liquid,
    [turn, anew] = useState(0);
  return {
    ref,
    filter: own ? <Ground key={turn} pool={pool!} over={over !== undefined} edge={edge} bend={bend} blank={() => anew(turn + 1)} /> : null,
    style: { borderRadius: corner * k, ...(own ? OWN : {}) },
  };
}
interface GroundProps {
  pool: Pool;
  over: boolean;
  edge: number;
  bend: number;
  /** Its picture is gone. */ blank(): void;
}
function Ground({ pool, over, edge, bend, blank }: GroundProps): JSX.Element {
  const ink = useRef<HTMLCanvasElement>(null),
    tell = useEffectEvent(blank);
  useEffect(() => onBlank(ink.current!, () => tell()), []);
  useLayoutEffect(() => {
    const l = pool.liquid,
      sheet = ink.current!.parentElement!;
    if (!l) return;
    const g = new Ghost(ink.current!, sheet, l.canvas, edge, bend, over ? l.canvas.nextElementSibling : null),
      paint = (): void => g.paint(),
      free = l.cover();
    g.place();
    l.after.add(paint);
    l.touch();
    // The letters take longer than the liquid: defer past the opening paint so ⌘K/Stage accepts the first keystroke without a DOM-walk stall.
    let dead = false,
      firstFrame = 0;
    const marks = (): void => {
        if (dead) return;
        g.letters();
        l.touch();
      },
      // Under a sheet that was there before its room, that room still fills with what it reads.
      timers = [620, ...(over ? [1600, 3200, 6400] : [])].map((ms) => setTimeout(marks, ms));
    firstFrame = requestAnimationFrame(() => {
      firstFrame = 0;
      if (!dead) timers.push(setTimeout(marks, 32));
    });
    let late: ReturnType<typeof setTimeout> | undefined;
    const o = new ResizeObserver(() => {
      const moved = g.place();
      if (moved === 'none') return;
      l.redraw();
      if (moved === 'full') {
        clearTimeout(late);
        late = setTimeout(marks, 160);
      }
    });
    o.observe(sheet);
    return () => {
      dead = true;
      cancelAnimationFrame(firstFrame);
      free();
      o.disconnect();
      l.after.delete(paint);
      clearTimeout(late);
      for (const t of timers) clearTimeout(t);
    };
  }, [pool, over, edge, bend]);
  return (
    <>
      <canvas ref={ink} className="ghost" aria-hidden />
      <i className="ghost" aria-hidden />
    </>
  );
}
