/**
 * Work that nobody waits for yet, as a room that is built before somebody goes there. Each piece of it waits for a moment in which the page has nothing to do and
 * the hand rests, so that whoever is pressing, writing or scrolling never meets it.
 */
import { sleep } from '@intafaced/contracts/sleep';

/** For so long the hand has to rest before a piece. Whoever never rests waits no longer than `AT_MOST` for the next one. */
const RESTS_MS = 200,
  AT_MOST = 3_000;
const HAND = ['pointerdown', 'pointermove', 'wheel', 'keydown'] as const;

const idle = (): Promise<unknown> =>
  new Promise((go) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(go) : setTimeout(go, 60)));

/** What it returns waits for the next free moment. `over` ends the listening and every wait. */
export function freeMoments(over: AbortSignal): () => Promise<void> {
  let hand = performance.now();
  const touched = (): void => void (hand = performance.now());
  for (const kind of HAND) addEventListener(kind, touched, { capture: true, passive: true, signal: over });
  return async () => {
    const since = performance.now();
    do await (over.aborted ? null : idle());
    while (!over.aborted && performance.now() - hand < RESTS_MS && performance.now() - since < AT_MOST && (await sleep(50)) === undefined);
  };
}
/** A thin line, or one that somebody pays by the piece, carries only what is looked at. */
export function thinLine(): boolean {
  const line = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!line?.saveData || /2g|3g/.test(line?.effectiveType ?? '');
}
