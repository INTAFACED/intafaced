import { changedHands, pageSession } from '../features/session/page-session';
import { pageAt } from './next-paths';
import { bringLater } from './later-half';
import { stopped } from './stopped';

// One app, for everybody and at every address: nothing here asks or remembers which.
const ASK_AGAIN_MS = 2_000;
/** Nobody has answered yet who this is. That says nothing about the person: the server takes a new version, or a phone has no line. */
function unsaid(): boolean {
  const { session, restoreFailed } = pageSession.getState();
  return session === null && restoreFailed;
}
/** The page says that it waits, and asks until somebody answers. Without that, somebody who is signed in would stand at the door. */
async function untilSaid(standBy: (askNow: () => void) => () => void): Promise<void> {
  let askNow: () => void = () => undefined;
  const answered = standBy(() => askNow());
  while (unsaid()) {
    await new Promise<void>((go) => {
      const soon = setTimeout(go, ASK_AGAIN_MS);
      askNow = () => {
        clearTimeout(soon);
        go();
      };
    });
    await pageSession.retryRestore();
  }
  answered();
}

/** What a browser keeps for a person carries their own number in its name. */
const SOMEBODYS = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
/**
 * Whoever comes from the film sees the desk at once. Where nobody was ever signed in it is drawn before the server has said who this is, as it stands behind
 * the door: the answer is a whole way to the server and back, and a page that Chrome opens out of sight while the film stands at its end can't even ask yet,
 * because nobody gives it a turn between the tabs. The question is asked as always, and a sign-in that turns up after all changes that desk as one at the
 * door does.
 */
function standsAtOnce(): boolean {
  if (new URLSearchParams(location.search).get('from') !== 'film') return false;
  try {
    return !Object.keys(localStorage).some((key) => SOMEBODYS.test(key));
  } catch {
    return true;
  }
}
const says = () => () => undefined;

/**
 * Asks who this is and opens the app for them, or for a visitor. The files come while the server is still asked. A file that doesn't come is told by
 * `stopped`, which loads the page again once and never in a circle.
 */
export async function openTheApp(): Promise<void> {
  const atOnce = standsAtOnce();
  const plug = import.meta.env.VITE_EARLY ? import('../next/live') : null;
  if (import.meta.env.VITE_EARLY) void import('react-dom/client');
  const files = import('../next/boot');
  // The page that this address opens comes with them. A failed fetch is told below, where it is waited for.
  files.then((next) => next.comeAlong()).catch(() => undefined);
  void files.then(async () => {
    const { stoodAt } = await import('../next/base/first-picture');
    while (stoodAt() === null) await new Promise((go) => setTimeout(go, 20));
    await new Promise((go) => setTimeout(go, 250));
    await bringLater();
  });
  try {
    const answered = pageSession.start();
    if (atOnce) (await files).open(true);
    await answered;
    if (import.meta.env.VITE_EARLY === '2' && plug && !atOnce && !unsaid() && !location.search && pageAt(location.pathname) !== 'door') void plug.then((one) => one.openPlug());
    if (unsaid()) await untilSaid(atOnce ? says : (await files).standBy);
    if (!atOnce) (await files).open();
    // Somebody else's sign-in, found here without a step of theirs: nothing that was read for the one before them may stay. At the door they lead themselves on.
    pageSession.subscribe(() => {
      if (changedHands() && pageAt(location.pathname) !== 'door') location.reload();
    });
  } catch (error) {
    await stopped(error);
  }
}
