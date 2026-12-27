import { takeEarlyAnswer } from '../../shared/early-question';
import { mindingTheOuterLogin } from './outer-login-over';
import { createSessionController, createSessionRefresher } from './session-restore';

/** The app has no room for a sub-account. A tab that stood in one before opens the person's own account, and never shows one for the other. */
const NO_SUB_ACCOUNT = { read: () => null, write: () => undefined };

/** The one sign-in of this page. */
export const pageSession = createSessionController({
  refresher: mindingTheOuterLogin(createSessionRefresher({ early: takeEarlyAnswer })),
  tabMemory: NO_SUB_ACCOUNT,
});

let last: string | null = null,
  changed = false;
pageSession.subscribe(() => {
  const { session, restoring, restoreFailed } = pageSession.getState(),
    who = session?.userId;
  // What stands there before the app does waits for nothing else, and nobody else may have told it.
  if (who || !(restoring || restoreFailed)) globalThis.window?.__ifcFrame?.tell(who ?? null);
  if (!who || who === last) return;
  changed = last !== null;
  last = who;
});
/** Whether somebody else was signed in on this page before the person who is now. Then the page has to begin anew before it shows anything of theirs. */
export const changedHands = (): boolean => changed;

/** Planted. */
export const planted = () => globalThis.window?.__planted?.();

/** Signs this browser out in every tab. */
export const signOut = () => pageSession.logout();
