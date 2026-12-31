/**
 * The film may hold a picture of the desk a person is about to sit at (`enter/shown-ahead.ts`). Once somebody signs in or out, or hides their amounts, in any
 * tab, it shows a desk that isn't theirs any more. Whoever changes that takes it away here: the desk that made it and the film both hear so at once.
 */
export const SHOWS = 'intafaced.next.film.shows';
export function pictureGone(): void {
  try {
    localStorage.removeItem(SHOWS);
  } catch {
    // then the film was never shown one
  }
}

interface Who {
  getState(): { session: { userId: string; subAccountId?: string | null } | null; restoring: boolean };
  subscribe(tell: () => void): () => void;
}
/** `gone` is called as often as somebody else is here than before. That a page finds out who is here is no change. */
export function onceSomebodyElse(who: Who, gone: () => void): () => void {
  let last: string | null = null,
    known = false;
  const look = (): void => {
    const { session, restoring } = who.getState();
    if (restoring) return;
    const now = session && [session.userId, session.subAccountId ?? ''].join(' ');
    const other = known && now !== last;
    [last, known] = [now, true];
    if (other) gone();
  };
  look();
  return who.subscribe(look);
}
