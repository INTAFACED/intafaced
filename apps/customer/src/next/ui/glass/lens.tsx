/** A sheet can stand before any room has drawn a background. Only the room needs the renderer. */
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type JSX,
} from 'react';
import { onBlank } from '../../base/blank.ts';
import { Ghost } from './ghost.ts';
import type { Liquid } from './liquid.ts';
import { useLook } from './tone.ts';

export interface Pool {
  liquid: Liquid | null;
  /** Something moves: the panes are measured at every picture for that long. */ stir(ms?: number): void;
  add(el: HTMLElement, look: Look): () => void;
}
export interface Look {
  r: number;
  dark: number;
  tint: readonly [number, number, number, number];
  lift: number;
  edge: number;
}
export const PoolIs = createContext<Pool>({ liquid: null, stir: () => {}, add: () => () => {} });
export const usePool = (): Pool => useContext(PoolIs);

/** The liquid that stands on the page, for glass that lies on a room without being a part of it: the door, and the card with the wallets. */
let stands: Pool | null = null;
const hear = new Set<() => void>();
function show(pool: Pool | null): void {
  stands = pool;
  for (const f of hear) f();
}
export function stand(pool: Pool): () => void {
  show(pool);
  return () => {
    if (stands === pool) show(null);
  };
}
const watchStanding = (f: () => void): (() => void) => {
  hear.add(f);
  return () => void hear.delete(f);
};
export const useStanding = (): Pool | null => useSyncExternalStore(watchStanding, () => stands);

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
    liquid = pool?.liquid ?? null,
    own = draws && !!liquid,
    [turn, anew] = useState(0);
  // When the graphics start anew the pool stays and its liquid is another one: an open sheet has to hear of that, or its ground is never drawn again.
  useStanding();
  return {
    ref,
    filter: own ? (
      <Ground key={turn} liquid={liquid} over={over !== undefined} edge={edge} bend={bend} blank={() => anew(turn + 1)} />
    ) : null,
    style: { borderRadius: corner * k, ...(own ? OWN : {}) },
  };
}
interface GroundProps {
  liquid: Liquid;
  over: boolean;
  edge: number;
  bend: number;
  /** Its picture is gone. */ blank(): void;
}
function Ground({ liquid: l, over, edge, bend, blank }: GroundProps): JSX.Element {
  const ink = useRef<HTMLCanvasElement>(null),
    tell = useEffectEvent(blank);
  useEffect(() => onBlank(ink.current!, () => tell()), []);
  useLayoutEffect(() => {
    const sheet = ink.current!.parentElement!,
      g = new Ghost(ink.current!, sheet, l.canvas, edge, bend, over ? l.canvas.nextElementSibling : null),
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
  }, [l, over, edge, bend]);
  return (
    <>
      <canvas ref={ink} className="ghost" aria-hidden />
      <i className="ghost" aria-hidden />
    </>
  );
}
