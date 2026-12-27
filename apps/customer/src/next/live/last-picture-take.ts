/** Takes the last picture of a room (`last-picture.ts`) once nobody looks, or for a while nobody touches the page. */
import { keptHere } from '../../shared/kept-here';
import { nameOf, namesOf, STORE, type Draw, type Of } from './last-picture';

/** So long nobody touched anything: what takes a moment of the page's time is felt by nobody then. */
export const QUIET_MS = 8_000;
/** A page that is only closed, and never hidden before, leaves one that is at most about this old. */
export const EVERY_MS = 180_000;
const LOOKS_MS = 4_000,
  /** Somebody who changes tabs back and forth doesn't need one each time. */
  AGAIN_MS = 15_000;
const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

interface Now {
  readonly user: string | null;
  readonly whose: string | null;
}
/** Takes away every file but those that this person's notes name. */
async function sweep(user: string | null): Promise<void> {
  const mine = namesOf(user).flatMap((name) => {
    const note = keptHere.get(name);
    return note === null ? [] : [(JSON.parse(note) as { in: readonly [store: string, file: string] }).in[1]];
  });
  if (!mine.length) return void (await caches.delete(STORE));
  const all = await caches.open(STORE);
  for (const one of await all.keys()) if (!mine.includes(new URL(one.url).pathname)) await all.delete(one);
}

export function takes(now: () => Now, of: Of, draw: Draw): () => void {
  let touched = Date.now(),
    taken = 0,
    busy = false,
    over = false;
  const take = async (): Promise<void> => {
    const { user, whose } = now();
    if (busy || over || whose === null) return;
    // Somebody else may be here a moment later, or the same person with another account.
    const same = (): boolean => !over && now().whose === whose && now().user === user;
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
          localStorage.setItem(name, JSON.stringify({ account: whose, ...about, in: [STORE, file] }));
          taken = Date.now();
        }
      } catch {
        // no room for the note: then none is better than an old one
        keptHere.drop(name);
      }
      await sweep(now().user);
    } catch {
      // this browser can't draw one, or keeps nothing
      over = true;
    } finally {
      busy = false;
    }
  };
  const touch = (): void => void (touched = Date.now()),
    left = (): void => {
      if (document.visibilityState === 'hidden' && Date.now() - taken > AGAIN_MS) void take();
    },
    timer = setInterval(() => {
      const at = Date.now();
      // Out of sight before all of it had come: then as soon as it has.
      if (document.visibilityState === 'hidden' ? !taken : at - touched > QUIET_MS && at - taken > EVERY_MS) void take();
    }, LOOKS_MS);
  for (const one of TOUCHES) addEventListener(one, touch, { capture: true, passive: true });
  document.addEventListener('visibilitychange', left);
  // A file may have stayed behind when a page was closed in the middle. A new one waits until that is cleared away.
  busy = true;
  void (typeof caches !== 'undefined' && now().whose !== null ? sweep(now().user) : Promise.resolve())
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
