/**
 * One movement for every way out of a desk into Home: the desk stands over what comes, goes box by box, and its lines run home into the button Desk
 * (`desk-way.ts`, drawn in `enter/load.ts`). The page that holds both lends it here, so that a room can call it without knowing of that page.
 */
import { flushSync } from 'react-dom';

type Fold = (change: () => void, whole: boolean) => boolean;
let fold: Fold | null = null;
/** For the page alone. */
export function lendFold(one: Fold): () => void {
  fold = one;
  return () => {
    if (fold === one) fold = null;
  };
}
/**
 * `change` takes the desk away and brings what comes, at once. It is called exactly once, also where nothing moves (less movement asked for, no desk there).
 * `whole`: all 420 ms of it, for a moment that is seen once. Without it, only the first time in a visit, and short after that.
 */
export function foldDesk(change: () => void, whole = false): void {
  const now = (): void => flushSync(change);
  if (!fold?.(now, whole)) now();
}
