/**
 * The arithmetic of a ladder comes once somebody makes one: most people never do, and it would be read by everybody before a page stands.
 * Until it is here a ladder has no figures, and nothing of one can be sent.
 */
type Ladder = typeof import('./ladder');
let here: Ladder | null = null,
  coming: Promise<void> | null = null;

export const ladderNow = (): Ladder | null => here;
export const bringLadder = (): Promise<void> =>
  (coming ??= import('./ladder').then(
    (it) => {
      here = it;
    },
    (why: unknown) => {
      coming = null;
      throw why;
    },
  ));
