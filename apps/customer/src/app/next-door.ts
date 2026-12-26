import { changedHands, pageSession } from '../features/session/page-session';
import { pageAt } from './next-paths';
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
 * Chrome opens the desk out of sight while the film stands at its end. A page nobody sees gets no turn between the tabs, so it can't ask yet who this is,
 * and the desk would begin to draw itself only once they are there. Where nobody was ever signed in it is drawn meanwhile, as it stands behind the door.
 * The question is asked as always, and a sign-in that turns up after all changes that desk as one at the door does.
 */
function standsAhead(): boolean {
  if (!('prerendering' in document) || document.prerendering !== true) return false;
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
  const ahead = standsAhead();
  const files = import('../next/boot');
  // The page that this address opens comes with them. A failed fetch is told below, where it is waited for.
  files.then((next) => next.comeAlong()).catch(() => undefined);
  try {
    const answered = pageSession.start();
    if (ahead) (await files).open();
    await answered;
    if (unsaid()) await untilSaid(ahead ? says : (await files).standBy);
    if (!ahead) (await files).open();
    // Somebody else's sign-in, found here without a step of theirs: nothing that was read for the one before them may stay. At the door they lead themselves on.
    pageSession.subscribe(() => {
      if (changedHands() && pageAt(location.pathname) !== 'door') location.reload();
    });
  } catch (error) {
    await stopped(error);
  }
}
