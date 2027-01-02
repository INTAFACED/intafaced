import { startTransition, useCallback, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import type { Known, Live } from '../plug.ts';
import { away, onAway, unseen } from './windows.ts';

const asleep = new Set<() => void>();
/**
 * Draws whatever changed since this tab was last seen, also while nobody sees it. For somebody who has signed out in another tab: the first picture of a tab
 * that is seen again can still be the last one that was drawn, so nothing of theirs waits for that.
 */
export function drawUnseen(): void {
  const all = [...asleep];
  asleep.clear();
  for (const f of all) f();
}
if (typeof document !== 'undefined')
  onAway(() => {
    if (!away() && asleep.size) startTransition(drawUnseen);
  });
const watches = new WeakMap<Live<unknown>['watch'], Live<unknown>['watch']>();
/** Listens for a screen: in a tab nobody sees, or behind the other screen, nothing is drawn, and coming back it hears at once of whatever changed. Never for money. */
export function whileSeen(watch: Live<unknown>['watch']): Live<unknown>['watch'] {
  let mine = watches.get(watch);
  if (!mine)
    watches.set(
      watch,
      (mine = (f) => {
        const off = watch(() => {
          if (unseen()) asleep.add(f);
          else f();
        });
        return () => {
          asleep.delete(f);
          off();
        };
      }),
    );
  return mine;
}

/**
 * A live value in a component. Only this component draws again, and only when the value changed. So read it in the
 * smallest component that shows it, not at the top of the page.
 */
export function useLive<T>(live: Live<T>): Known<T> {
  // A stand-in that makes a new `{ is: 'loading' }` at every call would send React round in circles.
  const read = useCallback((): Known<T> => {
    const now = live.read();
    return now.is === 'loading' ? LOADING : now;
  }, [live]);
  return useSyncExternalStore(whileSeen(live.watch), read, read);
}
const LOADING = { is: 'loading' } as const;
/** The same for what makes itself heard, also in a tab nobody sees and behind the other screen. What only draws rests there, with `useLive`. */
export function useUnseen<T>(live: Live<T>): Known<T> {
  const read = useCallback((): Known<T> => {
    const now = live.read();
    return now.is === 'loading' ? LOADING : now;
  }, [live]);
  return useSyncExternalStore(live.watch, read, read);
}

const scrollers = new WeakMap<Element, IntersectionObserver>();
const rows = new WeakMap<Element, (near: boolean) => void>();
/** So far outside its list a row counts as in sight already, in px: three rows of the desk. */
const AHEAD = 72;
const OUT_OF_SIGHT_MS = 1_000;
/**
 * `useLive` for a row of a list that scrolls (`.scroll`), and whether the row has to be drawn now. Out of sight that is once a second, and at once when it
 * comes near: twelve rows that each worked out an example at every price took more of the page's time than the two that stood on the screen.
 */
export function useNear<T>(live: Live<T>, row: { readonly current: Element | null }): readonly [now: Known<T>, draws: boolean] {
  const [sight] = useState(() => ({ near: true, hears: null as (() => void) | null, drawnAt: 0 }));
  const held = useMemo<Live<T>>(() => {
    let shown = live.read();
    const read = (): Known<T> => (sight.near ? (shown = live.read()) : shown);
    return {
      read,
      watch(draw) {
        let later: ReturnType<typeof setTimeout> | undefined;
        const tell = (): void => {
          clearTimeout(later);
          later = undefined;
          shown = live.read();
          draw();
        };
        sight.hears = tell;
        const off = live.watch(() => {
          if (sight.near) tell();
          else later ??= setTimeout(tell, OUT_OF_SIGHT_MS);
        });
        shown = live.read();
        return () => {
          clearTimeout(later);
          sight.hears = null;
          off();
        };
      },
    };
  }, [live, sight]);
  const now = useLive(held),
    [, came] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const one = row.current,
      list = one?.closest('.scroll');
    if (!one || !list || typeof IntersectionObserver !== 'function') return;
    let sees = scrollers.get(list);
    if (!sees) {
      const around = { root: list, rootMargin: `${AHEAD}px 0px` };
      sees = new IntersectionObserver((all) => all.forEach((it) => rows.get(it.target)?.(it.isIntersecting)), around);
      scrollers.set(list, sees);
    }
    rows.set(one, (near) => {
      const comes = near && !sight.near;
      sight.near = near;
      if (!comes) return;
      sight.hears?.();
      came();
    });
    sees.observe(one);
    return () => {
      sees.unobserve(one);
      sight.near = true;
    };
  }, [row, sight]);
  const draws = sight.near || performance.now() - sight.drawnAt >= OUT_OF_SIGHT_MS;
  if (draws) sight.drawnAt = performance.now();
  return [now, draws];
}

/** One part of a live value: `usePart(plug.quote(id), (q) => q.mark)`. Draws again only when that part changed. */
export function usePart<T, P extends string | number | boolean | null>(live: Live<T>, part: (value: T) => P): Known<P> {
  const kept = useRef<Known<P>>({ is: 'loading' });
  const pick = useRef(part);
  pick.current = part;
  const read = useCallback((): Known<P> => {
    const now = live.read();
    const next: Known<P> = now.is === 'known' || now.is === 'old' ? { is: now.is, value: pick.current(now.value), at: now.at } : now;
    const was = kept.current;
    const same =
      was.is === next.is &&
      (!('value' in was) || !('value' in next) || Object.is(was.value, next.value)) &&
      (was.is !== 'old' || next.is !== 'old' || was.at === next.at) &&
      (was.is !== 'unknown' || next.is !== 'unknown' || was.why === next.why);
    return same ? was : (kept.current = next);
  }, [live]);
  return useSyncExternalStore(whileSeen(live.watch), read, read);
}

/**
 * The same for a place that shows only the figures: the live line says several times a second that they still stand, and that alone draws nothing. Hears at once
 * when a figure changes, when it is no longer known and when it is again. For what depends on how old an answer is, such as an order, take `useLive`.
 */
export function useFigures<T>(live: Live<T>): Known<T> {
  const kept = useRef<Known<T>>(LOADING);
  const read = useCallback((): Known<T> => {
    const now = live.read(),
      was = kept.current;
    if (now.is === 'loading') return (kept.current = LOADING);
    return now.is === 'known' && was.is === 'known' && Object.is(was.value, now.value) ? was : (kept.current = now);
  }, [live]);
  return useSyncExternalStore(whileSeen(live.watch), read, read);
}

/** Listens to several at once, however many there are: another number whenever one of them changed. `key` says which they are. */
export function useAll(lives: readonly Live<unknown>[], key: string): number {
  const [n, tell] = useReducer((x: number) => x + 1, 0),
    now = useRef(lives);
  now.current = lives;
  useEffect(() => {
    if (!now.current.length) return;
    const offs = now.current.map((live) => whileSeen(live.watch)(tell));
    // One of them can have changed between the draw and here.
    tell();
    return () => offs.forEach((off) => off());
  }, [key]);
  return n;
}

/** The time, every `ms`: for an age or a countdown. Use it in the small component that shows it. */
export function useNow(ms = 1000): number {
  const [now, set] = useState(Date.now);
  useEffect(() => {
    const tell = (): void => {
      if (!unseen()) set(Date.now());
    };
    const timer = setInterval(tell, ms);
    const off = onAway(tell);
    return () => {
      clearInterval(timer);
      off();
    };
  }, [ms]);
  return now;
}

export const known = <T>(k: Known<T> | undefined): T | null => (k && 'value' in k ? k.value : null);
