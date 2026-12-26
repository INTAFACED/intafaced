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
/** So long a room stands alone before those beside it are built. */
const REST_AFTER_MS = 1_500;
/**
 * The next room beside the one that stands, built before anybody goes there: at rest, and only in the moments the page leaves free. A first press on Markets
 * used to wait for its files and then for all of it to be drawn, one to three seconds. `missing`: what isn't built yet, asked once the page has rested. What
 * it returns ends it; whoever built one begins anew for the next.
 */
export function buildNext<R extends string>(
  since: number,
  missing: () => readonly R[],
  { files, build }: { files(room: R): Promise<unknown>; build(room: R): void },
): () => void {
  const over = new AbortController(),
    free = freeMoments(over.signal);
  void (async () => {
    // Whoever just came looks at this room first. What it has to read and draw goes before all of this.
    await sleep(Math.max(0, since + REST_AFTER_MS - performance.now()));
    for (const room of missing()) {
      await free();
      if (over.signal.aborted) return;
      // Files that didn't come are asked for again by whoever opens that room, who also hears of it.
      const came = await files(room).then(
        () => true,
        () => false,
      );
      if (!came) continue;
      await free();
      if (!over.signal.aborted) build(room);
      return;
    }
  })();
  return () => over.abort();
}
/** A thin line, or one that somebody pays by the piece, carries only what is looked at. */
export function thinLine(): boolean {
  const line = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!line?.saveData || /2g|3g/.test(line?.effectiveType ?? '');
}
/** So long it waits at most: a page out of sight draws no picture. */
const DRAWN_MS = 100;
/** Right after the next picture was drawn. What was said just before stands on the screen by then, however long this takes. */
export function afterNextPicture(go: () => void): void {
  let went = false;
  const once = (): void => {
    if (went) return;
    went = true;
    clearTimeout(late);
    go();
  };
  const late = setTimeout(once, DRAWN_MS);
  requestAnimationFrame(() => {
    // a task of its own comes after the picture that this frame draws
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      once();
    };
    port2.postMessage(null);
  });
}
