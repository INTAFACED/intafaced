/**
 * The last picture of a room, kept on this device, so that it stands there again as soon as the next visit knows who this is (`frame/last.ts`). It is only
 * to look at: no order, review or size can read anything out of it.
 *
 * It belongs to one person and one account, as their own screen does. Whoever signs out, in any tab, changes the account or hides their amounts takes it away,
 * and nobody finds the one of somebody else. When it is taken is decided here: once nobody looks, or for a while nobody touches the page.
 */
import { onForgetDeviceSessionKeys } from '../../shared/device-session-key';
import { keptHere } from '../../shared/kept-here';
import { FRAME } from '../base/first-picture';
import type { Store } from './store';

const NAME = /^intafaced\.next\..+\.last-picture$/;
/** What it begins with says whose it is: a whole picture isn't read for that. */
const startOf = (account: string): string => `{"account":${JSON.stringify(account)},`;
const nameOf = (user: string | null): string => `intafaced.next.${user ?? 'visitor'}.last-picture`;
/** So long nobody touched anything: what takes a moment of the page's time is felt by nobody then. */
export const QUIET_MS = 8_000;
/** A page that is only closed, and never hidden before, leaves one that is at most about this old. */
export const EVERY_MS = 180_000;
const LOOKS_MS = 4_000,
  /** Somebody who changes tabs back and forth doesn't need one each time. */
  AGAIN_MS = 15_000;
const TOUCHES = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;

export interface Whose {
  /** Null for a visitor, and as long as nobody knows. */
  readonly userId: Store<string | null>;
  readonly visits: Store<boolean>;
  /** The person, their wallet, the exchange and the account behind it. Null while one of them isn't known. */
  readonly account: Store<string | null>;
  readonly hidden: Store<boolean>;
}

export function createLastPicture({ userId, visits, account, hidden }: Whose) {
  /** Whose screen this is. Null: nobody can say it yet, or it may not be kept. */
  const whose = (): string | null => {
    if (hidden.read()) return null;
    if (userId.read() !== null) return account.read();
    return visits.read() ? 'visitor' : null;
  };
  const forget = (but?: string): void => {
    let gone = false;
    for (const name of keptHere.names())
      if (NAME.test(name) && name !== but) {
        keptHere.drop(name);
        gone = true;
      }
    // Also the one that may still stand on this page.
    if (gone) document.getElementById(FRAME)?.remove();
  };
  const look = (): void => {
    if (hidden.read()) return forget();
    const user = userId.read();
    if (user === null) return;
    const mine = nameOf(user),
      now = account.read();
    forget(mine);
    if (now !== null && keptHere.get(mine)?.startsWith(startOf(now)) === false) forget();
  };

  /** `draw` gives the picture as text, or null when there is nothing worth keeping. It is asked only while the room stands. */
  function keep(draw: (user: string | null) => Promise<Readonly<Record<string, unknown>> | null>): () => void {
    let touched = Date.now(),
      taken = 0,
      busy = false,
      over = false;
    const take = async (): Promise<void> => {
      const mine = whose(),
        user = userId.read();
      if (busy || over || mine === null) return;
      busy = true;
      try {
        const picture = await draw(user);
        // Somebody else may be here by now, or the same person with another account.
        if (!picture || over || whose() !== mine || userId.read() !== user) return;
        const name = nameOf(user);
        try {
          localStorage.setItem(name, JSON.stringify({ account: mine, ...picture }));
          taken = Date.now();
        } catch {
          // no room for it: then none is better than an old one
          keptHere.drop(name);
        }
      } catch {
        // this browser can't draw one
        over = true;
      } finally {
        busy = false;
      }
    };
    const touch = (): void => void (touched = Date.now()),
      left = (): void => {
        if (document.visibilityState === 'hidden' && Date.now() - taken > AGAIN_MS) void take();
      },
      timer = setInterval(() => {
        const now = Date.now();
        if (document.visibilityState === 'visible' && now - touched > QUIET_MS && now - taken > EVERY_MS) void take();
      }, LOOKS_MS);
    for (const one of TOUCHES) addEventListener(one, touch, { capture: true, passive: true });
    document.addEventListener('visibilitychange', left);
    return () => {
      over = true;
      clearInterval(timer);
      for (const one of TOUCHES) removeEventListener(one, touch, { capture: true });
      document.removeEventListener('visibilitychange', left);
    };
  }
  function start(): () => void {
    look();
    const stops = [userId.watch(look), account.watch(look), hidden.watch(look), onForgetDeviceSessionKeys(() => forget())];
    return () => {
      for (const stop of stops) stop();
    };
  }
  return { keep, start };
}
