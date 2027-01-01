/** What the lock on sign-in changes allows, in one place: the account, the form, Search and the order itself ask it, so none offers what another refuses. */
import type { SignInLock } from '../plug/person.ts';
import { dateWords, timeWords } from './locale.ts';

/** `unlock` is the only one that offers it. `unread`: it is theirs, and whether they can unlock it isn't known. */
export type LockWay = 'unlock' | 'waits' | 'frozen' | 'no proof' | 'support' | 'nobody knows' | 'unread';

/** Null: nothing is locked, or that isn't known. `proof` and `frozen` are null where they couldn't be read, and then nothing is offered. */
export function lockWay(lock: SignInLock | undefined, proof: boolean | null, frozen: boolean | null): LockWay | null {
  if (lock?.is !== 'locked') return null;
  if (lock.by === 'us') return 'support';
  if (lock.by === null) return 'nobody knows';
  if (lock.until !== null) return 'waits';
  if (frozen) return 'frozen';
  if (frozen === null || proof === null) return 'unread';
  return proof ? 'unlock' : 'no proof';
}
/** Only these are for Support. */
export const forSupport = (way: LockWay | null): boolean => way === 'support' || way === 'no proof' || way === 'nobody knows';

/** "Monday 4 January at 14:05", where the device is. */
export const lockEnds = (at: number): string =>
  `${dateWords(at, { weekday: 'long', day: 'numeric', month: 'long' })} at ${timeWords(at, { hour: '2-digit', minute: '2-digit' })}`;

export function lockWords(way: LockWay, until: number | null): string {
  switch (way) {
    case 'unlock':
      return 'You locked them.';
    case 'waits':
      return `You locked them and asked to unlock. The lock ends ${lockEnds(until ?? 0)}.`;
    case 'frozen':
      return 'You locked them. Unfreeze the account first.';
    case 'no proof':
      return 'You locked them. Unlocking needs a passkey or an authenticator, and your account has none.';
    case 'support':
      return 'Support locked them. Only Support can unlock them.';
    case 'nobody knows':
      return 'Who locked them can’t be read right now.';
    case 'unread':
      return 'You locked them. Whether you can unlock them can’t be read right now.';
  }
}
