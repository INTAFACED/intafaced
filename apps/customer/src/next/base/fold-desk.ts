/**
 * One movement for every way out of a desk into Home: the desk stands over what comes, goes box by box, and its lines run home into the button Desk
 * (`desk-way.ts`, drawn in `enter/load.ts`). The page that holds both lends it here, so that a room can call it without knowing of that page.
 */
import { flushSync } from 'react-dom';

type Open = typeof import('../desk-way').openWay;
let ready: Open | null = null;
const waiting = new Set<(open: Open) => void>();

/** The desk brings its animation with it, even when opened inside a replay. */
export function deskHere(open: Open): void {
  ready = open;
  for (const start of waiting) start(open);
  waiting.clear();
}

/** Keep the very first press, including one that started the download. The desk then follows the pointer itself. */
export function whenDeskHere(start: (way: ReturnType<Open>) => void): () => void {
  if (ready) {
    start(ready());
    return () => {};
  }
  const hand = { x: -1, y: -1 };
  const point = (e: PointerEvent): void => {
    hand.x = e.clientX;
    hand.y = e.clientY;
  };
  const off = (): void => {
    window.removeEventListener('pointerdown', point, true);
    window.removeEventListener('pointermove', point, true);
  };
  const begin = (open: Open): void => {
    off();
    start(open(hand));
  };
  window.addEventListener('pointerdown', point, { capture: true, passive: true });
  window.addEventListener('pointermove', point, { capture: true, passive: true });
  waiting.add(begin);
  return () => {
    waiting.delete(begin);
    off();
  };
}

type Fold = (change: () => void, there?: string) => boolean;
let fold: Fold | null = null;
/** What came of a decision, on Home. */
export const RESULT = '.glass :is(.rp-done-grid, .rp-race-grid)';
/** For the page alone. */
export function lendFold(one: Fold): () => void {
  fold = one;
  return () => {
    if (fold === one) fold = null;
  };
}
/**
 * `change` takes the desk away and brings what comes, at once. It is called exactly once, also where nothing moves (less movement asked for, no desk there).
 * `there`: what has to stand below it before the desk goes. Such a moment is seen once and takes all 420 ms. Without it they are for the first time in a
 * visit, and it is short after that.
 */
export function foldDesk(change: () => void, there?: string): void {
  const now = (): void => flushSync(change);
  if (!fold?.(now, there)) now();
}
