/** How a phone page opens another: as a sheet above the one at `at` (−1 is Home). Null closes what stands above `at`. */
import { createContext, useContext, useSyncExternalStore } from 'react';
import { isDec } from '../../base/dec.ts';
import { drawnAt } from '../../base/larger-text.ts';
import type { MarketId } from '../../plug.ts';
import type { Page } from '../columns/trail.ts';

/** Pages only the phone has: closing a part of a trade, picked by share; selling a coin he owns, from the wallet or from trading. */
export type Extra = { k: 'close'; id: string; market: MarketId; share?: string } | { k: 'sell'; id: string };
export type Any = Page | Extra;
export type Open = (page: Any | null, at?: number) => void;
/** Whether the phone's form for a coin can hold what a sentence said of it. It counts dollars to pay and coins to sell: anything else would be left out in silence. */
export const fills = (p: Page): boolean => p.k === 'swap' && !!(p.amount || p.at) && (!p.amount || isDec(p.amount));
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
      requestAnimationFrame(() => {
        for (const f of waiting.splice(0)) f();
      });
  };
  addEventListener('pointerup', up, true);
  addEventListener('pointercancel', up, true);
}
export function afterLift(f: () => void): void {
  if (down) waiting.push(f);
  else f();
}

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
if (typeof window !== 'undefined') {
  const v = window.visualViewport,
    look = (): void => {
      const page = ruler(),
        full = page.offsetHeight || innerHeight;
      tallest = Math.max(tallest, full);
      const next = keyboardAt(
        !!document.activeElement?.matches('input:not([type=checkbox]),textarea'),
        full,
        tallest,
        ...inSight(v ?? { height: innerHeight, scale: 1, offsetTop: 0 }, drawnAt(), page.getBoundingClientRect().top),
      );
      if (next.types === keys.types && next.lift === keys.lift && next.pan === keys.pan && next.see === keys.see) return;
      keys = next;
      for (const f of hear) f();
    };
  let after: ReturnType<typeof setTimeout> | undefined;
  const soon = (): void => {
    setTimeout(look, 0);
    // What an iPhone moved up for the keyboard it doesn't always move back.
    clearTimeout(after);
    after = setTimeout(() => {
      if (!keys.types && enlargedBy(v?.scale ?? 1, drawnAt()) === 1 && (v?.offsetTop || scrollY)) scrollTo(0, 0);
    }, 360);
  };
  tallest = innerHeight;
  addEventListener('focusin', soon);
  addEventListener('focusout', soon);
  addEventListener('resize', look);
  addEventListener('scroll', look);
  v?.addEventListener('resize', look);
  v?.addEventListener('scroll', look);
  addEventListener('orientationchange', () => {
    tallest = 0;
  });
}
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
export const useTyping = (): boolean =>
  useSyncExternalStore(
    watch,
    () => keys.types,
    () => false,
  );

const FORM = new Set<Any['k']>([
  'swap',
  'trade',
  'taken',
  'exit',
  'margin',
  'close',
  'sell',
  'send',
  'shift',
  'people',
  'suresell',
  'sure',
  'suremoney',
  'markets',
]);
/** The answer that says an order didn't go out, and offers it again. */
const refused = (p: Any | undefined): boolean => p?.k === 'done' && p.out.result === 'refused';
const REVIEW = new Set<Any['k']>(['sure', 'suremoney', 'suresell']),
  ANSWER = new Set<Any['k']>(['done', 'move', 'sold']);
/** The coin that a form, a review or an answer is about. Empty: money that moves, or several of them. */
const about = (p: Any): string => {
  const it =
    'draft' in p
      ? 'market' in p.draft
        ? p.draft.market
        : null
      : 'market' in p
        ? p.market
        : p.k === 'swap' || p.k === 'sell'
          ? p.id
          : p.k === 'sold'
            ? p.asset
            : null;
  return (it ?? '').replace(/^.*:/, '').replace(/-.*$/, '');
};
/** How many of the sheets stay under a page that is opened from the one at `from`. */
export function staysUnder(sheets: readonly Any[], from: number, page: Any): number {
  const opener = sheets[from];
  // The next try takes the place of the refusal: going back while it is on its way must not say that nothing was sent, and offer it once more.
  if (page.k === 'sure' && refused(opener)) return from;
  if (!ANSWER.has(page.k)) return from + 1;
  // What was sent is over: its form goes away under it, so that putting the receipt away leads back to where it began.
  const over = (p: Any): boolean => FORM.has(p.k) || refused(p);
  if (opener && REVIEW.has(opener.k)) {
    let stays = from;
    while (stays > 0 && over(sheets[stays - 1]!)) stays--;
    return stays;
  }
  // Its review was put away before the answer came. The form of the same order is over all the same; one for something else is somebody's own work.
  let stays = from + 1;
  while (stays > 0 && over(sheets[stays - 1]!) && about(sheets[stays - 1]!) === about(page)) stays--;
  return stays;
}
