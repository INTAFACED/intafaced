/**
 * A part of the app that no first screen runs, in a file of its own. It comes by itself once the page stands and has nothing to do, or as soon as somebody
 * presses what needs it. A try that failed is over, so the next press asks again.
 */
import { sleep } from '@intafaced/contracts/sleep';
import { stoodAt } from '../base/first-picture';
import { freeMoments } from '../base/free';

/** What the page has to draw and read itself goes first, for so long. */
const REST_MS = 400;
const LOOKS_MS = 50;
/** A page that never says it stands is left alone no longer than this. */
const AT_MOST_MS = 5_000;

export interface LateCode<T> {
  /** Null: it isn't here yet. */
  now(): T | null;
  ask(): Promise<T>;
  /** From now on it comes by itself. Only the first call counts. */
  atRest(): void;
}

export function lateCode<T>(load: () => Promise<T>): LateCode<T> {
  let here: T | null = null;
  let coming: Promise<T> | null = null;
  let rests = false;
  const ask = (): Promise<T> =>
    (coming ??= load().then(
      (came) => (here = came),
      (error: unknown) => {
        coming = null;
        throw error;
      },
    ));
  return {
    now: () => here,
    ask,
    atRest() {
      if (rests || here || typeof window === 'undefined') return;
      rests = true;
      const over = new AbortController(),
        free = freeMoments(over.signal);
      void (async () => {
        const since = performance.now();
        while (stoodAt() === null && performance.now() - since < AT_MOST_MS) await sleep(LOOKS_MS);
        await sleep(REST_MS);
        await free();
        over.abort();
        // Nobody waits for it here. Whoever presses asks again, and hears of it.
        await ask().catch(() => undefined);
      })();
    },
  };
}
