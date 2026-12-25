import { useSyncExternalStore } from 'react';
import type { ApiResult } from './api';

/** What a venue that is up says about itself; each reader's own schema keeps the rest. */
type Told = { available?: unknown; venue?: { practice?: unknown } };

let practice = false;
const listeners = new Set<() => void>();

/**
 * Every read of `/venue/status` passes its answer through here, so the mark needs no request of its own. A visitor without an
 * account hears it from the public market list instead (`data/venue-market-states.ts`).
 */
export function notePractice<S extends object>(read: Promise<ApiResult<S>>): Promise<ApiResult<S>> {
  void read.then(
    (answer) => {
      if (!answer.ok) return;
      const told: Told = answer.data;
      if (told.available === true && told.venue) setPractice(told.venue.practice === true);
    },
    () => undefined,
  );
  return read;
}

export function setPractice(next: boolean): void {
  if (next === practice) return;
  practice = next;
  for (const listener of listeners) listener();
}

export const isPractice = (): boolean => practice;

/** True while the venue says its balances and orders are play money (`UserVenueDescriptor.practice`). */
export function usePractice(): boolean {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isPractice,
    isPractice,
  );
}
