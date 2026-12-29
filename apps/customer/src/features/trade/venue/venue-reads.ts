import { attachRead, readSnapshot, type LiveRead, type Load, type SharedRead, type Subscriber } from './shared-read';

export { asOfOf, clockOf, reloadAllVenueReads, type LiveRead } from './shared-read';

/** One read of the venue. Everybody who asks for the same key shares the read. */
export function venueRead<T>(key: string, load: Load<T>, everyMs: number, live?: LiveRead<T>, retryMs = everyMs, keepsLastAnswer = false) {
  const asks = { load, everyMs, retryMs, live, keepsLastAnswer } as Subscriber['current'];
  return {
    // Everybody who watches counts for themselves: with one entry for all, the first to leave would end the read for the others.
    subscribe: (listener: () => void) => attachRead(key, { current: asks }, listener),
    getSnapshot: () => readSnapshot(key) as SharedRead<T>,
  };
}
