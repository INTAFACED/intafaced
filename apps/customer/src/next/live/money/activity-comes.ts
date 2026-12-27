/**
 * The days, the results, the years and the typed search of Activity (`activity-late.ts`) come in a file of their own: in the first free moment once somebody's
 * lines are here, or as soon as anything that needs them is looked at. Until then those answers are loading, and they go on by themselves.
 */
import { sleep } from '@intafaced/contracts/sleep';
import { freeMoments } from '../../base/free';
import { LOADING, type Answer, type Get, type Store } from '../store';

type Late = typeof import('./activity-late');

/** What the page has to draw and read itself goes first, for so long. */
const REST_MS = 400;
/** After a failure the next one who looks asks again, and never sooner than this: what is drawn anew because it failed would else ask for ever. */
const AGAIN_MS = 1_000;
const FAILED = { missing: 'unread', why: 'A part of the app didn’t load. Open this again, or reload the page.' } as const;

export function createLate(load: () => Promise<Late>) {
  let code: Late | null = null;
  let is: 'not asked' | 'coming' | 'failed' = 'not asked';
  let failedAt = -Infinity;
  let rests = false;
  let again: ReturnType<typeof setTimeout> | undefined;
  const watchers = new Set<() => void>();
  const tell = (): void => {
    // one that begins to watch because it was told isn't told again
    const all = [...watchers];
    for (const one of all) one();
  };
  let going: Promise<Late | null> | null = null;
  /** One request, however many ask. Null: it didn’t come. */
  function ask(): Promise<Late | null> {
    if (code) return Promise.resolve(code);
    return is === 'coming' && going ? going : (going = fetchIt());
  }
  async function fetchIt(): Promise<Late | null> {
    clearTimeout(again);
    again = undefined;
    const anew = is === 'failed';
    is = 'coming';
    // whoever asks is still beginning to watch
    if (anew) queueMicrotask(tell);
    try {
      code = await load();
    } catch {
      is = 'failed';
      failedAt = performance.now();
    }
    tell();
    return code;
  }
  const store: Store<Late | 'coming' | 'failed'> = {
    read: () => code ?? (is === 'failed' ? 'failed' : 'coming'),
    watch(onChange) {
      const own = (): void => onChange();
      watchers.add(own);
      if (is === 'not asked') void ask();
      else if (is === 'failed') again ??= setTimeout(() => void ask(), Math.max(0, failedAt + AGAIN_MS - performance.now()));
      return () => void watchers.delete(own);
    },
  };
  return {
    ask,
    /** An answer that is made with it. */
    needs<T>(get: Get, work: (late: Late) => Answer<T>): Answer<T> {
      // also for whoever only reads and never watches
      if (is === 'not asked') void ask();
      const now = get(store);
      return now === 'coming' ? LOADING : now === 'failed' ? FAILED : work(now);
    },
    /** From now on it comes by itself, once the page has nothing else to do. */
    atRest(): void {
      if (rests || code || typeof addEventListener !== 'function') return;
      rests = true;
      void (async () => {
        const over = new AbortController();
        const free = freeMoments(over.signal);
        await sleep(REST_MS);
        await free();
        over.abort();
        if (is === 'not asked') void ask();
      })();
    },
  };
}
export const late = createLate(() => import('./activity-late'));
