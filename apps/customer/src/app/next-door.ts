import { IDENTITY_AUTH_VISITOR_FRONT } from '@intafaced/contracts/identity-auth-procedures';
import { mayOpenNext, pageSession, signedOut } from '../features/session/page-session';
import { createApiClient } from '../shared/api';
import { FROM_A_LINK, rememberNext } from './front';

async function toTheOldFront(): Promise<void> {
  // `signOut` tells the page before it has its own promise: one turn later it has
  await Promise.resolve();
  await signedOut();
  rememberNext(false);
  location.reload();
}

/** What our server says about somebody who isn't signed in. Asked once a page; until it answers it is a no. */
let visitorsMay = false;
async function askForVisitors(): Promise<void> {
  const answer = await createApiClient().call(IDENTITY_AUTH_VISITOR_FRONT, undefined);
  visitorsMay = answer.ok && answer.data.front === 'next';
}
/** The new front has no page for the ways into an account yet, so today's one opens for whoever isn't signed in. */
const WAY_IN = /^\/(login|register|reg|invite|findPwd|cannot-sign-in|appeal)(\/|$)/;
function may(): boolean {
  if (FROM_A_LINK.test(location.pathname)) return false;
  return pageSession.getState().session === null ? visitorsMay && !WAY_IN.test(location.pathname) : mayOpenNext();
}

/**
 * Asks the server whether this account, or somebody without one, gets the new front, and opens it only after a yes. This runs
 * only in a browser that had that yes before, so the files are fetched while the server is asked. After a no, at an address only the old front has a page for, or when the server takes the account off its list,
 * the page starts again with the old one.
 */
export async function askForNext(): Promise<void> {
  const files = import('../next/boot');
  // a failed fetch is told below, where it is waited for
  files.catch(() => undefined);
  await pageSession.start();
  const asked = askForVisitors();
  if (pageSession.getState().session === null) await asked;
  if (!may()) return toTheOldFront();
  let close: () => void = () => undefined;
  const stop = pageSession.subscribe(() => {
    if (may()) return;
    stop();
    close();
    void toTheOldFront();
  });
  try {
    const next = await files;
    if (may()) close = next.open();
  } catch (error) {
    stop();
    reportError(error);
    await toTheOldFront();
  }
}
