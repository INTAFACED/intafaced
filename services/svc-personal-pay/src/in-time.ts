import { setTimeout as sleep } from 'node:timers/promises';

/** One answer may take so long. Whoever doesn't answer in time is asked again after everybody else. */
const ANSWERS_MS = 4_000;

/** The answer of somebody outside, or an error once it takes too long. What they still do afterwards isn't undone by that: ask again, never anew. */
export async function inTime<T>(answer: Promise<T>): Promise<T> {
  const waited = new AbortController();
  const late = sleep(ANSWERS_MS, undefined, { signal: waited.signal }).then(() => Promise.reject(new Error('no answer in time')));
  try {
    return await Promise.race([answer, late]);
  } finally {
    waited.abort();
  }
}
