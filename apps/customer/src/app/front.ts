import type { SessionController, SessionState } from '../features/session/session-restore';
import type { Startable } from '../shared/running';
import { inNext } from './next-paths';

/**
 * Which front an account gets is said by the server alone, in its sign-in answer (`front: 'next'`). The browser only
 * remembers that there was such an answer, so that the next page load asks again before it draws anything. Setting this by
 * hand opens no account in the new front: the page asks, hears no, and opens the old one (`next-door.ts`).
 */
export const FRONT_MEMORY = 'intafaced.front.v1';
/** The head script in `boot.ts` puts this on the page when it left the old front's styles out. */
export const ASKING = 'data-front-asking';
/**
 * Our server puts this on every page while the new front is for everybody: then a browser that was never here asks too, visitors
 * included. It opens nothing by itself either: whoever asks still hears it from the server.
 */
export const FOR_EVERYBODY = 'data-front-for-everybody';

/** Whether this browser asks for the new front before it draws. The head script in `boot.ts` decides the same. */
export function remembersNext(): boolean {
  try {
    if (hadNext()) return true;
    return document.documentElement.hasAttribute(FOR_EVERYBODY) && !rests();
  } catch {
    return false;
  }
}

/**
 * Whether somebody had the new front in this browser by the server's own yes, and nobody has heard a no here since. It stays after a sign-out: whoever
 * comes back finds the door they know. Set by hand it shows that door to a visitor, and nobody's account.
 */
export function hadNext(): boolean {
  try {
    return localStorage.getItem(FRONT_MEMORY) === 'next';
  } catch {
    return false;
  }
}

export function rememberNext(yes: boolean): void {
  try {
    if (yes) localStorage.setItem(FRONT_MEMORY, 'next');
    else localStorage.removeItem(FRONT_MEMORY);
  } catch {}
}

/** Loads a page. The same address again, or one that differs only after its #, wouldn't load anything by itself. */
export function loadPage(to: string, replace: boolean): void {
  if (to.split('#')[0] === location.pathname + location.search) {
    history.replaceState(null, '', to);
    return location.reload();
  }
  return replace ? location.replace(to) : location.assign(to);
}

/** When the new front last couldn't open in this tab, such as when one of its files didn't come. */
export const COULD_NOT_OPEN = 'intafaced.front.could-not-open';
export const LET_IT_REST_MS = 60_000;
export function couldNotOpen(): void {
  try {
    sessionStorage.setItem(COULD_NOT_OPEN, String(Date.now()));
  } catch {}
}
/** Without this rest, a new front that can't open and an old one that opens it by itself would load the page for ever. */
function rests(): boolean {
  try {
    return Date.now() - Number(sessionStorage.getItem(COULD_NOT_OPEN) ?? 0) < LET_IT_REST_MS;
  } catch {
    return true;
  }
}

/**
 * The old front keeps the server's newest answer for the next page load. When this page finds a person's sign-in again and the
 * answer is the new front, it opens at once: nobody has begun anything here yet. It never swaps the front under a person's hands:
 * a sign-in that is only renewed, or one that comes back while they are doing something, is kept for the next page. Whoever signs
 * in on a page is led on by that page, once it has said all it has to say (`WayInSheet`, `navigate`).
 */
export function frontKeeper(controller: Pick<SessionController, 'getState' | 'subscribe'>): Startable {
  let before: Pick<SessionState, 'session' | 'restoring' | 'restoreFailed'> = { session: null, restoring: true, restoreFailed: false };
  let begun = false;
  let leaving = false;
  const begin = () => {
    begun = true;
  };
  const keep = () => {
    const was = before;
    before = controller.getState();
    const { session } = before;
    // a sub-account's own sign-in doesn't say it; the person's main one does
    if (session && !session.subAccountId) {
      rememberNext(session.front === 'next');
      // While the page asks who this is, it shows nothing to begin on. After a missed answer it does, and asks again by itself.
      const found = !was.session && (was.restoring || (was.restoreFailed && !begun));
      if (found && !leaving && remembersNext() && inNext(location.pathname) && !rests()) {
        leaving = true;
        loadPage(location.pathname + location.search + location.hash, true);
      }
    }
  };
  let stop: () => void = () => undefined;
  return {
    start() {
      stop = controller.subscribe(keep);
      for (const touch of ['pointerdown', 'keydown']) addEventListener(touch, begin, { capture: true, passive: true });
      keep();
    },
    stop() {
      stop();
      for (const touch of ['pointerdown', 'keydown']) removeEventListener(touch, begin, { capture: true });
    },
  };
}
