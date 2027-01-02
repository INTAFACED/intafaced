/**
 * A part of the app whose files come only once it is needed. What is here is drawn at once: `lazy` would show an empty page for a third of a
 * second first, even with the files in hand. Files that didn't come leave everything around it as it is, and are asked for again.
 */
import { createElement, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ComponentType, type JSX } from 'react';
import { stopped } from '../../../app/stopped.ts';
import { useOnLayout } from './kept.ts';

/** Where its files are. `again` asks for them once more. */
export interface Way<P> {
  is: ComponentType<P> | null;
  failed: boolean;
  again(): void;
}
export interface Later<P> {
  (props: P): JSX.Element;
  /** Asks for its files, or waits for those that are on their way. After a failure it asks anew. */
  prefetch(): Promise<void>;
  /** The same for a hand that comes near: a failure is told only to whoever opens it. */
  near(): void;
  /** For whoever draws the wait differently. `wanted`: it is needed now. */
  useWay(wanted: boolean): Way<P>;
}
const ONCE_MORE_MS = 1000;
/** `shut`: for what lies over a page, how it is put away again. */
export function later<P extends object>(load: () => Promise<ComponentType<P>>, shut?: (props: P) => () => void): Later<P> {
  let here: ComponentType<P> | null = null,
    coming: Promise<void> | null = null;
  const heard = new Set<() => void>(),
    watch = (f: () => void): (() => void) => {
      heard.add(f);
      return () => {
        heard.delete(f);
      };
    },
    read = (): ComponentType<P> | null => here;
  const prefetch = (): Promise<void> =>
    (coming ??= load().then(
      (it) => {
        here = it;
        for (const f of heard) f();
      },
      (why: unknown) => {
        coming = null;
        throw why;
      },
    ));
  const useWay = (wanted: boolean): Way<P> => {
    const is = useSyncExternalStore(watch, read, read),
      [failed, fail] = useState(false),
      drawn = useRef(false),
      missing = wanted && !is;
    useEffect(() => {
      if (!missing) return;
      drawn.current = true;
      let t: ReturnType<typeof setTimeout> | undefined;
      // A line that dropped for a moment is back in one, so it is asked for once more by itself before anybody hears of it.
      prefetch().catch(() => {
        if (!drawn.current) return;
        t = setTimeout(() => {
          prefetch().catch((why: unknown) => {
            reportError(why);
            if (drawn.current) fail(true);
          });
        }, ONCE_MORE_MS);
      });
      return () => {
        clearTimeout(t);
        drawn.current = false;
        fail(false);
      };
    }, [missing]);
    const again = useCallback((): void => {
      fail(false);
      prefetch().catch((why: unknown) => {
        if (!drawn.current) return;
        fail(true);
        // There is a line and still no file, as after a new version: only the newest page knows where it lies now.
        if (navigator.onLine) void stopped(why, () => undefined);
        else reportError(why);
      });
    }, []);
    return { is, failed, again };
  };
  const It = (props: P): JSX.Element => {
    const way = useWay(true);
    return way.is ? createElement(way.is, props) : <Waits way={way} shut={shut?.(props)} />;
  };
  return Object.assign(It, { prefetch, near: () => void prefetch().catch(() => undefined), useWay });
}

const ASKED_AGAIN_MS = 20_000;
/** What is only an extra, such as a card beside the mouse: nothing stands there until it is here, and it is asked for again by itself. `wanted`: it is needed now. */
export function extra<P extends object>(
  load: () => Promise<ComponentType<P>>,
  wanted: (props: P) => boolean = () => true,
): ((props: P) => JSX.Element | null) & Pick<Later<P>, 'prefetch'> {
  const part = later(load);
  const It = (props: P): JSX.Element | null => {
    const now = wanted(props),
      { is, failed } = part.useWay(now);
    useEffect(() => {
      if (!failed) return;
      const asks = setInterval(part.near, ASKED_AGAIN_MS);
      return () => clearInterval(asks);
    }, [failed]);
    return now && is ? createElement(is, props) : null;
  };
  return Object.assign(It, { prefetch: part.prefetch });
}

interface WaitsProps {
  way: Pick<Way<never>, 'failed' | 'again'>;
  /** It lies over a page, which rests under a veil. This puts it away. */ shut?: (() => void) | undefined;
  /** What they pressed: they are back there when it is put away. */ from?: HTMLElement | null | undefined;
}
/** What had the focus before something waited for in its place took it. */
const pressed = new WeakMap<Element, HTMLElement | null>();
/** What has the focus now, or had it when the wait for this page began: where somebody is led back to when it closes. */
export function openedFrom(): HTMLElement | null {
  const on = document.activeElement as HTMLElement | null,
    wait = on?.closest('.later.over');
  return wait ? (pressed.get(wait) ?? null) : on;
}
/** What stands in its place meanwhile. The way out is there at once; the words come only when it takes long enough to be read. */
export function Waits({ way, shut, from }: WaitsProps): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useOnLayout([], () => {
    if (!shut) return;
    const back = from ?? (document.activeElement as HTMLElement | null);
    if (box.current) pressed.set(box.current, back);
    box.current?.focus({ preventScroll: true });
    // Once the page under it can be used again, and unless what came in its place took them.
    return () => queueMicrotask(() => goBack(back));
  });
  return (
    <>
      {shut ? <div className="later-veil" onClick={shut} /> : null}
      <div
        className={`broken later${shut ? ' over' : ''}`}
        ref={box}
        aria-busy={!way.failed}
        {...(shut ? { role: 'dialog', 'aria-modal': true, 'aria-label': way.failed ? 'It didn’t open' : 'Opening', tabIndex: -1 } : {})}
      >
        <p role={way.failed ? 'alert' : 'status'}>{way.failed ? 'This page didn’t come. The rest goes on.' : 'Opening…'}</p>
        {way.failed ? (
          <button type="button" className="press" onClick={way.again}>
            Open it again
          </button>
        ) : null}
        {shut ? (
          <button type="button" className="press quiet" onClick={shut}>
            Close
          </button>
        ) : null}
      </div>
    </>
  );
}
/** Whether the focus stands on nothing: the next Tab would begin at the top of the page. */
export const nowhere = (): boolean => !document.activeElement || document.activeElement === document.body;
/** Back to what opened a page that is gone, unless something else has the focus by now. Never into a field: that would bring the keyboard up. */
export function goBack(to: HTMLElement | null): void {
  if (nowhere() && to?.isConnected && !to.matches('input,textarea')) to.focus({ preventScroll: true });
}

/** So long a hand rests on a press before it means it: one that only goes past, or a finger that begins to scroll, brings nothing along. */
const RESTS_MS = 80;
/**
 * Brings a part along once somebody is about to open it, and never before: whoever only looks at the page doesn't pay for what they don't open.
 * `presses`: what opens it. The press itself asks for it too, so a quick one loses nothing.
 */
export function useIntent(part: Pick<Later<never>, 'near'>, presses: string): void {
  useEffect(() => {
    let on: Element | null = null,
      t: ReturnType<typeof setTimeout> | undefined;
    const pressOf = (x: EventTarget | null): Element | null => (x instanceof Element ? x.closest(presses) : null),
      off = (): void => {
        clearTimeout(t);
        on = null;
      },
      over = (e: Event): void => {
        const press = pressOf(e.target);
        if (press === on) return;
        off();
        if (!press) return;
        on = press;
        t = setTimeout(() => part.near(), RESTS_MS);
      },
      out = (e: PointerEvent): void => {
        if (pressOf(e.relatedTarget) !== on) off();
      };
    // A finger is told the same way, and `pointercancel` says that it scrolls.
    const how = { capture: true, passive: true } as const;
    document.addEventListener('pointerover', over, how);
    document.addEventListener('pointerout', out, how);
    document.addEventListener('pointercancel', off, how);
    document.addEventListener('focusin', over, how);
    return () => {
      off();
      document.removeEventListener('pointerover', over, how);
      document.removeEventListener('pointerout', out, how);
      document.removeEventListener('pointercancel', off, how);
      document.removeEventListener('focusin', over, how);
    };
  }, [part, presses]);
}
