/** The keyboard of a phone, and how much of the page it leaves. The door asks it too, which needs nothing else of `opens.ts`. */
import { useSyncExternalStore } from 'react';
import { drawnAt } from '../../base/larger-text.ts';

/**
 * The keyboard while somebody types. An iPhone lays it over the page and leaves the page as tall as it was, and moves what is seen up by `pan`
 * when the field would lie under it; since iOS 26 it calls the window as short as what is left of it all the same, so the page itself is
 * measured. An Android phone makes the page shorter by it. `lift` is what of the page's foot is covered then, and `see`
 * how much of the page can be seen. All three are 0 when nobody types: after the keyboard an iPhone may go on telling a rest of some 24 px.
 */
export interface Keyboard {
  types: boolean;
  lift: number;
  pan: number;
  see: number;
}

/** Less than this is a bar of the browser that came or went, never a keyboard. */
const LEAST = 120;
const NONE: Keyboard = { types: false, lift: 0, pan: 0, see: 0 };
/** `full`: the page's own height, `tallest` the most it had; `seen` and `pan`: how tall the part is that can be seen, and how far down it begins. */
export function keyboardAt(field: boolean, full: number, tallest: number, seen: number, pan: number): Keyboard {
  const over = full - seen;
  if (!field || (over <= LEAST && tallest - full <= LEAST)) return NONE;
  if (over <= LEAST) return { types: true, lift: 0, pan: 0, see: full };
  const by = Math.max(0, Math.min(over, Math.round(pan)));
  return { types: true, lift: Math.round(over - by), pan: by, see: Math.round(seen) };
}
/** What two fingers added to the size in which the page is drawn by itself. 1: nothing. */
export const enlargedBy = (scale: number, drawn: number): number => (scale / drawn > 1.01 ? scale / drawn : 1);
/**
 * How tall the part in sight would be, and how far down it begins, without that: less of the page in sight is no keyboard then. `top`: where the
 * page's own upper edge stands. An iPhone that moved the page up tells it there, or in `offsetTop`, or in both.
 */
export function inSight(v: Pick<VisualViewport, 'height' | 'scale' | 'offsetTop'>, drawn: number, top = 0): [seen: number, pan: number] {
  const by = enlargedBy(v.scale, drawn);
  return [v.height * by, by > 1 ? 0 : Math.max(v.offsetTop, -top)];
}
let keys = NONE,
  tallest = 0,
  rule: HTMLElement | null = null;
/** As tall as every page that is drawn over the whole window, and it stands where they stand. */
const ruler = (): HTMLElement => {
  if (!rule?.isConnected) {
    rule = document.createElement('i');
    rule.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1';
    document.documentElement.append(rule);
  }
  return rule;
};
const hear = new Set<() => void>();
const watch = (f: () => void): (() => void) => {
  hear.add(f);
  return () => {
    hear.delete(f);
  };
};
export const useKeyboard = (): Keyboard =>
  useSyncExternalStore(
    watch,
    () => keys,
    () => NONE,
  );
if (typeof window !== 'undefined') {
  const v = window.visualViewport,
    look = (fromScroll = false): void => {
      const field = !!document.activeElement?.matches('input:not([type=checkbox]),textarea');
      // Plain page scroll with no focused input and no active keyboard cannot open/close a keyboard: skip layout reads.
      if (fromScroll && !field && !keys.types) return;
      const page = ruler(),
        full = page.offsetHeight || innerHeight;
      tallest = Math.max(tallest, full);
      const next = keyboardAt(
        field,
        full,
        tallest,
        ...inSight(v ?? { height: innerHeight, scale: 1, offsetTop: 0 }, drawnAt(), page.getBoundingClientRect().top),
      );
      if (next.types === keys.types && next.lift === keys.lift && next.pan === keys.pan && next.see === keys.see) return;
      keys = next;
      for (const f of hear) f();
    };
  let frame = 0,
    pendingResize = false;
  const schedule = (fromScroll: boolean): void => {
    if (!fromScroll) pendingResize = true;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      const isScroll = !pendingResize;
      pendingResize = false;
      look(isScroll);
    });
  };
  let after: ReturnType<typeof setTimeout> | undefined;
  const soon = (): void => {
    setTimeout(() => look(false), 0);
    // What an iPhone moved up for the keyboard it doesn't always move back.
    clearTimeout(after);
    after = setTimeout(() => {
      if (!keys.types && enlargedBy(v?.scale ?? 1, drawnAt()) === 1 && (v?.offsetTop || scrollY)) scrollTo(0, 0);
    }, 360);
  };
  tallest = innerHeight;
  addEventListener('focusin', soon);
  addEventListener('focusout', soon);
  addEventListener('resize', () => schedule(false));
  addEventListener('scroll', () => schedule(true), { passive: true });
  v?.addEventListener('resize', () => schedule(false));
  v?.addEventListener('scroll', () => schedule(true));
  addEventListener('orientationchange', () => {
    tallest = 0;
  });
}
export const useTyping = (): boolean =>
  useSyncExternalStore(
    watch,
    () => keys.types,
    () => false,
  );
