import { mayOpenNext, pageSession, signedOut } from '../features/session/page-session';
import { rememberNext } from './front';

async function toTheOldFront(): Promise<void> {
  // `signOut` tells the page before it has its own promise: one turn later it has
  await Promise.resolve();
  await signedOut();
  rememberNext(false);
  location.reload();
}

/**
 * Asks the server whether this account gets the new front, and fetches the new front only after a yes. After a no, a
 * sign-out, or when the server takes the account off its list, the page starts again with the old one.
 */
export async function askForNext(): Promise<void> {
  await pageSession.start();
  if (!mayOpenNext()) return toTheOldFront();
  let close: () => void = () => undefined;
  const stop = pageSession.subscribe(() => {
    if (mayOpenNext()) return;
    stop();
    close();
    void toTheOldFront();
  });
  try {
    const next = await import('../next/boot');
    if (mayOpenNext()) close = next.open();
  } catch (error) {
    stop();
    reportError(error);
    await toTheOldFront();
  }
}
