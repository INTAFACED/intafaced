/** Which account Home may draw: the public snapshot of the read, or the copy itself. */
import type { Known, Time } from '../../plug.ts';

/**
 * A copy that stood here before this page was opened needs no snapshot: whatever this page reads is the copy's already. Until then their own last
 * figure stands, and says from when it is. The snapshot would be older still, and the sum would jump back to it and forward again.
 *
 * `copied`: when the copy was made. `opened`: when this page was. `account` is what is drawn (`plug.seen`), and `trades` what was read of them.
 */
export function isOwn(copied: Time, opened: Time, account: Known<unknown>, trades: Known<unknown>): boolean {
  if (copied >= opened) return false;
  // from the last visit: of the copy only if the copy stood then
  if (account.is === 'old') return account.at >= copied;
  return account.is === 'known' && trades.is !== 'loading';
}
