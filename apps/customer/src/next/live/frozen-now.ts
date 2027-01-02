const FROZEN_WITHIN_MS = 3_000;

interface Deps {
  readonly userId: () => string | null;
  /** What the signs at the name say, asked now and then. Null: nobody has said it yet. */
  readonly said: () => boolean | null;
  readonly watch: (hear: () => void) => () => void;
  /** Asks our service itself. Null: no answer. */
  readonly ask: (signal: AbortSignal) => Promise<boolean | null>;
  /** Has what the signs read asked again. */
  readonly again: () => void;
}

/**
 * Whether their account is frozen, as the signs at the name read it. `ask`: waits for that answer, or asks our service itself. Null: nobody could say. An
 * answer of our own that says something else than the signs has them read again, and counts until they have.
 */
export function frozenNow({ userId, said, watch, ask, again }: Deps): (ask: boolean | 'anew') => Promise<boolean | null> {
  let newest: { readonly user: string | null; readonly is: boolean; readonly until: number } | null = null;
  const known = (): boolean | null => {
    const shown = said();
    if (newest && (newest.user !== userId() || newest.is === shown || Date.now() >= newest.until)) newest = null;
    return newest?.is ?? shown;
  };
  return async (how) => {
    if (how === 'anew') {
      const user = userId();
      const is = await ask(AbortSignal.timeout(FROZEN_WITHIN_MS)).catch(() => null),
        shown = said();
      if (is !== null && shown !== null && is !== shown && user === userId()) {
        newest = { user, is, until: Date.now() + FROZEN_WITHIN_MS };
        again();
      }
      return is;
    }
    if (!how || known() !== null) return known();
    let stop = () => {};
    return new Promise<boolean | null>((resolve) => {
      const hear = () => known() !== null && resolve(known());
      setTimeout(() => resolve(known()), FROZEN_WITHIN_MS);
      stop = watch(hear);
      hear();
    }).finally(() => stop());
  };
}
