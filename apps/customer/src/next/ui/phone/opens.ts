/** How a phone page opens another: as a sheet above the one at `at` (−1 is Home). Null closes what stands above `at`. */
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { MarketId } from '../../plug.ts';
import type { Page } from '../columns/trail.ts';

/** Pages only the phone has: closing a part of a trade, picked by share; selling a coin he owns, from the wallet or from trading. */
export type Extra = { k: 'close'; id: string; market: MarketId; share?: string } | { k: 'sell'; id: string };
export type Any = Page | Extra;
export type Open = (page: Any | null, at?: number) => void;
export const Opens = createContext<Open>(() => {});
export const useOpens = (): Open => useContext(Opens);

/** Whoever must hear that a page opened: the line over the total goes back to now, so that every form and review stands on the figures of now. */
const opened = new Set<() => void>();
export const onOpen = (f: () => void): (() => void) => {
  opened.add(f);
  return () => {
    opened.delete(f);
  };
};
export const tellOpen = (): void => {
  for (const f of opened) f();
};

/** Runs `f` once no finger is on the glass, so that what opens never takes the tap of the finger that is still there. */
let down = 0;
const waiting: (() => void)[] = [];
if (typeof window !== 'undefined') {
  addEventListener(
    'pointerdown',
    () => {
      down++;
    },
    true,
  );
  const up = (): void => {
    down = Math.max(0, down - 1);
    if (!down)
      setTimeout(() => {
        for (const f of waiting.splice(0)) f();
      }, 80);
  };
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);
}
export function afterLift(f: () => void): void {
  if (down) waiting.push(f);
  else f();
}

/** How much of the screen the keyboard takes from below, in pixels. Safari keeps the page under it; this lifts what must stay in sight. */
let kb = 0;
const hear = new Set<() => void>();
if (typeof window !== 'undefined' && window.visualViewport) {
  const v = window.visualViewport,
    look = (): void => {
      const next = Math.max(0, Math.round(innerHeight - v.height - v.offsetTop));
      if (next !== kb) {
        kb = next;
        for (const f of hear) f();
      }
    };
  v.addEventListener('resize', look);
  v.addEventListener('scroll', look);
}
/** Whether somebody types with the keyboard up. An iPhone lays the keyboard over the page, an Android phone makes the page shorter by it: both count. */
let typing = false,
  tallest = 0;
if (typeof window !== 'undefined') {
  const look = (): void => {
      tallest = Math.max(tallest, innerHeight);
      const next = !!document.activeElement?.matches('input:not([type=checkbox]),textarea') && (kb > 0 || tallest - innerHeight > 120);
      if (next !== typing) {
        typing = next;
        for (const f of hear) f();
      }
    },
    soon = (): void => {
      setTimeout(look, 0);
    };
  tallest = innerHeight;
  addEventListener('focusin', soon);
  addEventListener('focusout', soon);
  addEventListener('resize', look);
  window.visualViewport?.addEventListener('resize', soon);
  addEventListener('orientationchange', () => {
    tallest = 0;
  });
}
export const useTyping = (): boolean =>
  useSyncExternalStore(
    (f) => {
      hear.add(f);
      return () => {
        hear.delete(f);
      };
    },
    () => typing,
    () => false,
  );
export const useKeyboard = (): number =>
  useSyncExternalStore(
    (f) => {
      hear.add(f);
      return () => {
        hear.delete(f);
      };
    },
    () => kb,
    () => 0,
  );
