/**
 * The last picture of a room, kept on this device, so that it stands there again as soon as the next visit knows who this is (`frame/last.ts`). It is only
 * to look at: no order, review or size can read anything out of it.
 *
 * It belongs to one person and one account, as their own screen does. Whoever signs out, in any tab, changes the account or hides their amounts takes it away,
 * and nobody finds the one of somebody else. After seven days it goes the next time the app opens, whoever opens it. Here stands whose it is and when it goes. How it is taken comes later, in a file of its own
 * (`last-picture-take.ts`), because nobody waits for that.
 */
import { onForgetDeviceSessionKeys } from '../../shared/device-session-key';
import { keptHere } from '../../shared/kept-here';
import { FRAME } from '../base/first-picture';
import type { Store } from './store';

/**
 * The picture is a file in the browser's own store. Beside it lies a note that says whose it is and where it stands: without one nobody finds the file. Everything
 * in `localStorage` is read before the page's first picture, so nothing large belongs there.
 */
export const STORE = 'intafaced.last-picture';
/** The desk's, and that of Home, which a computer and a phone have each for themselves. */
export type Of = 'last' | 'home';
export const nameOf = (user: string | null, of: Of): string => `intafaced.next.${user ?? 'visitor'}.${of}-picture`;
export const namesOf = (user: string | null): string[] => [nameOf(user, 'last'), nameOf(user, 'home')];
const NAME = /^intafaced\.next\..+\.(?:last|home)-picture$/;
const AFTER_MS = 4_000;
/** After this long it isn't shown any more (`frame/last.ts`, which comes alone and so says it for itself), and nobody has to come back for it to go. */
export const TOO_OLD_MS = 7 * 24 * 3_600_000;
const old = (note: string | null): boolean => {
  try {
    return !(Date.now() - (JSON.parse(note!) as { at: number }).at < TOO_OLD_MS);
  } catch {
    return true;
  }
};

export interface Whose {
  /** Null for a visitor, and as long as nobody knows. */
  readonly userId: Store<string | null>;
  /** The server has said that nobody is signed in. */
  readonly visits: Store<boolean>;
  /** The person, their wallet, the exchange and the account behind it. Null while one of them isn't known. */
  readonly account: Store<string | null>;
  readonly hidden: Store<boolean>;
}
/** Gives the picture and what belongs on its note, or null when there is nothing worth keeping. It is asked only while the room stands. */
export type Draw = (user: string | null) => Promise<{ readonly picture: Blob } | null>;

export function createLastPicture({ userId, visits, account, hidden }: Whose) {
  /** Whose screen this is. Null: nobody can say it yet, or it may not be kept. */
  const whose = (): string | null => {
    if (hidden.read()) return null;
    if (userId.read() !== null) return account.read();
    return visits.read() ? 'visitor' : null;
  };
  const forget = (but: readonly string[] = []): void => {
    let gone = false;
    for (const name of keptHere.names())
      if (NAME.test(name) && !but.includes(name)) {
        keptHere.drop(name);
        gone = true;
      }
    if (!gone) return;
    // Also the one that may still stand on this page.
    document.getElementById(FRAME)?.remove();
    if (typeof caches !== 'undefined') caches.delete(STORE).catch(() => undefined);
  };
  const look = (): void => {
    if (hidden.read()) return forget();
    const user = userId.read(),
      mine = namesOf(user),
      now = account.read();
    if (user === null && !visits.read()) return;
    // Also when the server says that nobody is signed in any more, though nobody signed out.
    forget(mine);
    // What a note begins with says whose it is.
    if (
      user !== null &&
      now !== null &&
      mine.some((name) => keptHere.get(name)?.startsWith(`{"account":${JSON.stringify(now)},`) === false)
    )
      forget();
  };

  function keep(of: Of, draw: Draw): () => void {
    let stop: (() => void) | null = null,
      over = false;
    const timer = setTimeout(
      () =>
        void import('./last-picture-take').then(
          ({ takes }) => {
            if (!over) stop = takes(() => ({ user: userId.read(), whose: whose() }), of, draw);
          },
          () => undefined,
        ),
      AFTER_MS,
    );
    return () => {
      over = true;
      clearTimeout(timer);
      stop?.();
    };
  }
  function start(): () => void {
    // Before anybody has said who this is.
    if (keptHere.names().some((name) => NAME.test(name) && old(keptHere.get(name)))) forget();
    look();
    const stops = [
      userId.watch(look),
      visits.watch(look),
      account.watch(look),
      hidden.watch(look),
      onForgetDeviceSessionKeys(() => forget()),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }
  return { keep, start };
}
