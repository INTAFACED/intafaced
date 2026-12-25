import { changedHands, pageSession } from '../features/session/page-session';
import { pageAt } from './next-paths';
import { stopped } from './stopped';

// One app, for everybody and at every address (project-state decision PR #5630): nothing here asks or remembers which.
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

/**
 * Asks who this is and opens the app for them, or for a visitor. The files come while the server is still asked. A file that doesn't come is told by
 * `stopped`, which loads the page again once and never in a circle.
 */
export async function openTheApp(): Promise<void> {
  const files = import('../next/boot');
  // The page that this address opens comes with them. A failed fetch is told below, where it is waited for.
  files.then((next) => next.comeAlong()).catch(() => undefined);
  try {
    await pageSession.start();
    if (unsaid()) await untilSaid((await files).standBy);
    (await files).open();
    // Somebody else's sign-in, found here without a step of theirs: nothing that was read for the one before them may stay. At the door they lead themselves on.
    pageSession.subscribe(() => {
      if (changedHands() && pageAt(location.pathname) !== 'door') location.reload();
    });
  } catch (error) {
    await stopped(error);
  }
}
