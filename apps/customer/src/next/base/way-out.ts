/**
 * What somebody needs to get out of a trade or to protect it is here before they press: closing, halving, turning, cancelling and a stop, with their review,
 * their signature and their receipt. A page can stand open for days, and by then our server may no longer have the files of its version. So each part is
 * really loaded, in the first moment the page leaves free, and one that didn't come is asked for again until it has. `way-out.test.ts` holds the other half:
 * nothing on that way asks for a file that isn't named to this.
 */
import { sleep } from '@intafaced/contracts/sleep';
import { freeMoments } from './free.ts';

/** What the page itself has to read and draw goes first. */
const REST_MS = 1_500;
/** After a part that didn't come. Each round waits twice as long, and a line that is back ends the wait. */
const AGAIN_MS = 2_000,
  AT_MOST_MS = 60_000;

const lineBack = (ms: number, over: AbortSignal): Promise<void> =>
  new Promise((go) => {
    const done = (): void => {
      clearTimeout(t);
      removeEventListener('online', done);
      over.removeEventListener('abort', done);
      go();
    };
    const t = setTimeout(done, ms);
    addEventListener('online', done);
    over.addEventListener('abort', done);
  });

/** Each part loads itself, and is done once it says so. What it returns ends it. */
export function bringWayOut(parts: readonly (() => Promise<unknown>)[]): () => void {
  const gone = new AbortController(),
    over = gone.signal,
    free = freeMoments(over);
  void (async () => {
    await sleep(REST_MS);
    let left = parts;
    for (let ms = AGAIN_MS; !over.aborted; ms = Math.min(ms * 2, AT_MOST_MS)) {
      await free();
      if (over.aborted) return;
      // All at once: until the last one is here, a press can still meet the gap.
      const came = await Promise.allSettled(left.map((part) => part()));
      left = left.filter((_, i) => came[i]!.status === 'rejected');
      if (left.length === 0) return gone.abort();
      await lineBack(ms, over);
    }
  })();
  return () => gone.abort();
}
