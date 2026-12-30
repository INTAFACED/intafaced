/** One thing at a time for one wallet, over all tabs of this browser: a payment that is being signed, or another account that takes the place of this one. */

/** A press waits this long for whatever else this browser does with the same wallet's money. */
const TURN_MS = 6_000;

export type Locks = Pick<LockManager, 'request'>;

/** Null: somebody else is at it. `waits`: a little, until they are done. */
export async function alone<T>(locks: Locks, owner: string, work: () => Promise<T>, waits: boolean): Promise<{ done: T } | null> {
  const name = `if.next.money.${owner.toLowerCase()}`;
  if (!waits) return locks.request(name, { ifAvailable: true }, async (lock) => (lock ? { done: await work() } : null));
  const over = new AbortController();
  let mine = false;
  const timer = setTimeout(() => over.abort(), TURN_MS);
  try {
    return await locks.request(name, { signal: over.signal }, async () => {
      mine = true;
      clearTimeout(timer);
      return { done: await work() };
    });
  } catch (error) {
    if (over.signal.aborted && !mine) return null;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
