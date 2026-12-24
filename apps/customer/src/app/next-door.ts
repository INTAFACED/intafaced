import { IDENTITY_AUTH_VISITOR_FRONT } from '@intafaced/contracts/identity-auth-procedures';
import { mayOpenNext, pageSession, questionLeft, signedOut } from '../features/session/page-session';
import { RETRYABLE_4XX } from '../features/session/session-restore';
import { createApiClient } from '../shared/api';
import { couldNotOpen, FOR_EVERYBODY, hadNext, loadPage, rememberNext } from './front';
import { FROM_A_LINK } from './next-paths';
import { stopped } from './stopped';

async function toTheOldFront(): Promise<void> {
  // `signOut` tells the page before it has its own promise: one turn later it has
  await Promise.resolve();
  await signedOut();
  // Signed out before anybody said what a visitor gets: that is no no, and the page asks again from its start.
  if (unsaid()) return location.reload();
  rememberNext(false);
  // Where the new front is for everybody the page asks again by itself: after a no it has to rest, or it would load for ever.
  if (document.documentElement.hasAttribute(FOR_EVERYBODY)) couldNotOpen();
  // Somebody who signed in at this door is in already: the old front's sign-in page would ask them again.
  if (pageSession.getState().session) {
    const on = (await import('../next/boot')).pastTheDoor(location);
    if (on) return loadPage(on, true);
  }
  location.reload();
}

/** What our server says about somebody who isn't signed in and never had the new front here. Asked once a page; null until it has answered. */
let visitorsMay: boolean | null = null;
async function askForVisitors(): Promise<void> {
  const answer = await createApiClient().call(IDENTITY_AUTH_VISITOR_FRONT, undefined);
  if (answer.ok) visitorsMay = answer.data.front === 'next';
  else if (answer.reason !== 'unreachable' && answer.reason !== 'uncertain' && !RETRYABLE_4XX.has(answer.status)) visitorsMay = false;
}
function may(): boolean {
  if (FROM_A_LINK.test(location.pathname)) return false;
  return pageSession.getState().session === null ? visitorsMay === true || hadNext() : mayOpenNext();
}

const ASK_AGAIN_MS = 2_000;
/** Another tab that asks at this moment goes first. The files don't wait for that. */
const FILES_WAIT_MS = 50;
/**
 * The new front's files run as soon as they are there, and for that long the page can do nothing else: a tenth of a second on a quick machine,
 * more than one on a busy one. So the question who this is leaves first, and its answer is on the way meanwhile. The files are fetched already
 * (`boot.ts`), so nothing comes later for it.
 */
async function filesAfterTheQuestion(): Promise<typeof import('../next/boot')> {
  await Promise.race([questionLeft, new Promise((go) => setTimeout(go, FILES_WAIT_MS))]);
  return import('../next/boot');
}

/** Nobody has answered yet: neither who this is, nor what somebody without a sign-in may see. */
function unsaid(): boolean {
  if (FROM_A_LINK.test(location.pathname)) return false;
  const { session, restoreFailed } = pageSession.getState();
  return session === null && (restoreFailed || (visitorsMay === null && !hadNext()));
}
/**
 * No answer says nothing about the person: the beta is taking a new version, or a phone has no line. The old front would show them
 * its sign-in page though they are signed in, so the page says that it waits, and asks until somebody answers.
 */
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
    if (pageSession.getState().restoreFailed) await pageSession.retryRestore();
    const { session, restoreFailed } = pageSession.getState();
    if (session === null && !restoreFailed) await askForVisitors();
  }
  answered();
}

/**
 * Asks the server whether this account, or somebody without one, gets the new front, and opens it only after a yes. For somebody without one a yes
 * that this browser heard before is enough. This runs only in a browser that had that yes, or where the new front is for everybody, so the files are fetched while the server is asked. After a no, at an address only the
 * old front has a page for, or when the server takes the account off its list, the page starts again with the old one.
 */
export async function askForNext(): Promise<void> {
  const known = pageSession.start();
  const files = filesAfterTheQuestion();
  // The page that this address opens comes with them. A failed fetch is told below, where it is waited for.
  files.then((next) => next.comeAlong()).catch(() => undefined);
  await known;
  const asked = askForVisitors();
  let stop: () => void = () => undefined;
  try {
    const { session, restoreFailed } = pageSession.getState();
    if (session === null && !restoreFailed && !hadNext()) await asked;
    if (unsaid()) await untilSaid((await files).standBy);
    if (!may()) return await toTheOldFront();
    let close: () => void = () => undefined;
    stop = pageSession.subscribe(() => {
      if (may()) return;
      stop();
      close();
      void toTheOldFront();
    });
    const next = await files;
    if (may()) close = next.open();
  } catch (error) {
    stop();
    // That is no no: it starts again, or says that it stopped.
    await stopped(error);
  }
}
