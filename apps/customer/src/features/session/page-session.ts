import { mindingTheOuterLogin } from './outer-login-over';
import { createSessionController, createSessionRefresher, type RefreshOutcome, type Session } from './session-restore';

let left: () => void = () => undefined;
/** Done as soon as this page's first question who is signed in is on its way. */
export const questionLeft = new Promise<void>((go) => (left = go));
const sending: typeof fetch = (...asked) => {
  const answer = fetch(...asked);
  left();
  return answer;
};

const refresher = mindingTheOuterLogin(createSessionRefresher({ fetch: sending }));
let listed: string | null = null;
let leaving: Promise<unknown> = Promise.resolve();

function note(outcome: RefreshOutcome): RefreshOutcome {
  if (outcome.kind === 'session') listed = outcome.session.front === 'next' ? outcome.session.userId : null;
  else if (outcome.kind !== 'unavailable') listed = null;
  return outcome;
}

/** The one sign-in of a page that shows the new front: the same cookie, tabs and rules as in the old one. */
export const pageSession = createSessionController({
  refresher: { ...refresher, refresh: (options) => refresher.refresh(options).then(note) },
});

/** Whether the server's newest answer lets the signed-in person see the new front. */
export function mayOpenNext(): boolean {
  const { session } = pageSession.getState();
  return session !== null && session.userId === listed;
}

/** Signs in with what a step of the door brought. The same answer says which front this person gets. */
export function arrive(session: Session): void {
  note({ kind: 'session', session });
  pageSession.commit(session);
}

/** Signs this browser out in every tab. */
export const signOut = () => {
  const done = pageSession.logout();
  leaving = done;
  return done;
};
/** Done when the server has heard of the sign-out, so that a page that reloads doesn't cut it off. */
export const signedOut = () => leaving;
