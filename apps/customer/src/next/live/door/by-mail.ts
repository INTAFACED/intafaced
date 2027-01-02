/** Is this address one of the links in our mails (`mail-links.ts`, `guest-letter.ts`)? Hardly anybody comes by one, so all they do comes in a file of its own. */
import { SUPPORT_GUEST_REQUEST_PATH, SUPPORT_GUEST_VERIFY_PATH } from '@intafaced/contracts/support-guest';

export const IN_SEARCH: ReadonlySet<string> = new Set(['/confirm-email', '/status/confirm', '/status/manage', '/status/unsubscribe']);
export const IN_HASH: ReadonlySet<string> = new Set(['/freeze/confirm', SUPPORT_GUEST_VERIFY_PATH]);

export type From = Pick<Location, 'pathname' | 'search' | 'hash' | 'origin'>;
/** What the address said. Its token leaves it at once, and not only when that file is here. */
export function takeByMail({ pathname, search, hash, origin }: From, leave: (to: string) => void): From | null {
  const path = pathname.replace(/(.)\/+$/, '$1');
  if (!IN_SEARCH.has(path) && !IN_HASH.has(path) && path !== SUPPORT_GUEST_REQUEST_PATH) return null;
  leave(path);
  return { pathname, search, hash, origin };
}
