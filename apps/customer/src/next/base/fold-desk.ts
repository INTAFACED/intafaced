/**
 * One movement for every way out of a desk into Home: the desk stands over what comes, goes box by box, and its lines run home into the button Desk
 * (`desk-way.ts`, drawn in `enter/load.ts`). The page that holds both lends it here, so that a room can call it without knowing of that page.
 */
import { flushSync } from 'react-dom';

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
