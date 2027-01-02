/** Takes the last picture of a room (`last-picture.ts`) once nobody looks, or for a while nobody touches the page. */
import { keptHere } from '../../shared/kept-here';
import { nameOf, STORE, sweep, type Draw, type Of, type Stands } from './last-picture';

/** So long nobody touched anything: what takes a moment of the page's time is felt by nobody then. */
export const QUIET_MS = 8_000;
/** A page that is only closed, and never hidden before, leaves one that is at most about this old. */
export const EVERY_MS = 180_000;
const LOOKS_MS = 4_000,
  /** Somebody who changes tabs back and forth doesn't need one each time. */
  AGAIN_MS = 15_000,
  /** After a trade the last one is gone, and this soon there may be another. */
  MOVED_MS = 30_000;
const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

interface Now {
  readonly user: string | null;
  readonly whose: string | null;
  /** So many times the page became another one: somebody else's, or theirs after a trade. */
  readonly changes: number;
  readonly stands: Stands;
}
export function takes(now: () => Now, of: Of, draw: Draw): () => void {
  let touched = Date.now(),
    taken = 0,
    then = 0,
    busy = false,
    over = false;
  const take = async (): Promise<void> => {
    const { user, whose, changes, stands } = now();
    if (busy || over || whose === null) return;
    // Somebody else may be here a moment later, or the same person with another account.
    // It is taken in steps, so a hand that came back in between could have put half of another room in it.
    const from = touched,
      same = (): boolean => !over && touched === from && now().whose === whose && now().user === user && now().changes === changes;
    busy = true;
    try {
      const drawn = await draw(user);
      if (!drawn || !same()) return;
      const { picture, ...about } = drawn,
        name = nameOf(user, of),
        file = `/last-picture/${crypto.randomUUID()}`;
      await (await caches.open(STORE)).put(file, new Response(picture));
      try {
        if (same()) {
          localStorage.setItem(name, JSON.stringify({ account: whose, ...about, stands, in: [STORE, file] }));
          taken = Date.now();
          then = changes;
        }
      } catch {
        // no room for the note: then none is better than an old one
        keptHere.drop(name);
      }
      await sweep();
    } catch {
      // this browser can't draw one, or keeps nothing
      over = true;
    } finally {
      busy = false;
    }
  };
  /** The one it took isn't there any more. */
  const gone = (): boolean => !taken || now().changes !== then;
  const touch = (): void => void (touched = Date.now()),
    left = (): void => {
      if (document.visibilityState === 'hidden' && (gone() || Date.now() - taken > AGAIN_MS)) void take();
    },
    timer = setInterval(() => {
      const at = Date.now();
      // Out of sight before all of it had come: then as soon as it has.
      if (document.visibilityState === 'hidden' ? gone() : at - touched > QUIET_MS && at - taken > (gone() ? MOVED_MS : EVERY_MS))
        void take();
    }, LOOKS_MS);
  for (const one of TOUCHES) addEventListener(one, touch, { capture: true, passive: true });
  document.addEventListener('visibilitychange', left);
  // A file may have stayed behind when a page was closed in the middle. A new one waits until that is cleared away.
  busy = true;
  void sweep()
    .catch(() => undefined)
    .then(() => {
      busy = false;
      // Whoever only looked in for a moment is gone before this file is here.
      left();
    });
  return () => {
    over = true;
    clearInterval(timer);
    for (const one of TOUCHES) removeEventListener(one, touch, { capture: true });
    document.removeEventListener('visibilitychange', left);
  };
}
