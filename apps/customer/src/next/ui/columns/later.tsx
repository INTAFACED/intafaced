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
      prefetch().catch((why: unknown) => {
        reportError(why);
        if (drawn.current) fail(true);
      });
      return () => {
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

interface WaitsProps {
  way: Pick<Way<never>, 'failed' | 'again'>;
  /** It lies over a page, which rests under a veil. This puts it away. */ shut?: (() => void) | undefined;
  /** What they pressed: they are back there when it is put away. */ from?: HTMLElement | null | undefined;
}
/** What stands in its place meanwhile. The way out is there at once; the words come only when it takes long enough to be read. */
export function Waits({ way, shut, from }: WaitsProps): JSX.Element {
  const box = useRef<HTMLDivElement>(null);
  useOnLayout([], () => {
    if (!shut) return;
    const back = from ?? (document.activeElement as HTMLElement | null);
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
function goBack(to: HTMLElement | null): void {
  const on = document.activeElement;
  if ((!on || on === document.body) && to?.isConnected && !to.matches('input,textarea')) to.focus({ preventScroll: true });
}

/** Once the page has come to rest, what lies one press away is brought along, so that the first press doesn't wait. */
export function useWarm(...all: readonly Pick<Later<never>, 'near'>[]): void {
  const parts = useRef(all);
  useEffect(() => {
    const go = (): void => {
      for (const one of parts.current) one.near();
    };
    // An iPhone doesn't say when it has nothing to do.
    if (!('requestIdleCallback' in window)) {
      const t = setTimeout(go, 2000);
      return () => clearTimeout(t);
    }
    const t = requestIdleCallback(go, { timeout: 5000 });
    return () => cancelIdleCallback(t);
  }, []);
}
