import type { SessionController } from '../features/session/session-restore';
import type { Startable } from '../shared/running';

/**
 * Which front an account gets is said by the server alone, in its sign-in answer (`front: 'next'`). The browser only
 * remembers that there was such an answer, so that the next page load asks again before it draws anything. Setting this by
 * hand opens nothing: the page asks, hears no, and opens the old front (`next-door.ts`).
 */
export const FRONT_MEMORY = 'intafaced.front.v1';
/** The head script in `boot.ts` puts this on the page when it left the old front's styles out. */
export const ASKING = 'data-front-asking';
/**
 * What a link in a mail or from Support leads to. Only the old front has a page for these, so it opens for everybody without
 * asking, and the browser keeps what it remembers: whoever goes on from there gets the front they had.
 */
export const FROM_A_LINK = /^\/(confirm-email|completePasswordReset|recover-account|freeze\/confirm|support\/guest)(\/|$)/;

export function remembersNext(): boolean {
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

/** The old front keeps the server's newest answer for the next page load. It never swaps the front under a person's hands. */
export function frontKeeper(controller: Pick<SessionController, 'getState' | 'subscribe'>): Startable {
  const keep = () => {
    const { session } = controller.getState();
    // a sub-account's own sign-in doesn't say it; the person's main one does
    if (session && !session.subAccountId) rememberNext(session.front === 'next');
  };
  let stop: () => void = () => undefined;
  return {
    start() {
      stop = controller.subscribe(keep);
      keep();
    },
    stop: () => stop(),
  };
}
