/** What is done to everything drawn on a chart at once, and the signs for it. */
import type { ForAll } from './draw-asked';
import type { Stage } from './stage';

const EYE = 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  LOCK = 'M6 11h12v9H6zM8.5 11V7.5a3.5 3.5 0 0 1 ';
export const GLYPHS = {
  shown: EYE,
  hidden: EYE + 'M4 3l16 18',
  locked: LOCK + '7 0V11',
  open: LOCK + '6.700-1',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
} as const;

export function forAll(stage: Stage, what: ForAll): void {
  if (what === 'remove') stage.dropAll();
  else if (what === 'hide' || what === 'show') stage.alterAll('hidden', what === 'hide');
  else stage.alterAll('locked', what === 'lock');
}
