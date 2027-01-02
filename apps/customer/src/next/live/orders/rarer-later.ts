/**
 * The arithmetic of the rarer presses comes once somebody makes one, or has an order that waits: it would otherwise be read by everybody before a page
 * stands. Until it is here such a press has no figures, and nothing of it can be sent.
 */
import type { Draft } from '../../plug';

type Rarer = typeof import('./rarer');
const RARER: ReadonlySet<Draft['do']> = new Set(['ladder', 'change order', 'move orders', 'flip', 'leave']);
let here: Rarer | null = null,
  coming: Promise<void> | null = null;

export const isRarer = (draft: Draft): boolean => RARER.has(draft.do) || (draft.do === 'open' && !!draft.spread);
export const rarerNow = (): Rarer | null => here;
export const bringRarer = (): Promise<void> =>
  (coming ??= import('./rarer').then(
    (it) => {
      here = it;
    },
    (why: unknown) => {
      coming = null;
      throw why;
    },
  ));
