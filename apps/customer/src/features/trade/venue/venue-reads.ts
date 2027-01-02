import { attachRead, readChanges, readSnapshot, type LiveRead, type Load, type SharedRead, type Subscriber } from './shared-read';

export { asOfOf, clockOf, reloadAllVenueReads, type LiveRead, type Load } from './shared-read';

/** One read of the venue. Everybody who asks for the same key shares the read. */
export function venueRead<T>(key: string, load: Load<T>, everyMs: number, live?: LiveRead<T>, retryMs = everyMs, keepsLastAnswer = false) {
  const asks = { load, everyMs, retryMs, live, keepsLastAnswer } as Subscriber['current'];
  return {
    // Everybody who watches counts for themselves: with one entry for all, the first to leave would end the read for the others.
    subscribe: (listener: () => void) => attachRead(key, { current: asks }, listener),
    getSnapshot: () => readSnapshot(key) as SharedRead<T>,
    /** While its count stands still, neither `getSnapshot` nor `asOfOf` says anything new. A source without one has to be asked each time. */
    changes: readChanges as { readonly count: number } | undefined,
  };
}
