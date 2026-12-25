import type { SUPPORT_GUEST_REQUEST_PATH, SUPPORT_GUEST_VERIFY_PATH } from '@intafaced/contracts/support-guest';

// Keep the paths checked against the contract without loading the Support schemas on every page.
const REQUEST: typeof SUPPORT_GUEST_REQUEST_PATH = '/support/guest/request';
const VERIFY: typeof SUPPORT_GUEST_VERIFY_PATH = '/support/guest/verify';
const IN_SEARCH = ['/confirm-email', '/status/confirm', '/status/manage', '/status/unsubscribe'] as const;
const IN_HASH = ['/freeze/confirm', VERIFY] as const;
const KEPT = 'support-guest-access';

export interface MailAction {
  path: (typeof IN_SEARCH)[number] | (typeof IN_HASH)[number];
  token: string;
}
export interface GuestAddress {
  origin: string;
  access: string;
}
export type MailAddress = MailAction | GuestAddress;

/** Strip the address before fetching the page. A reload during the fetch must still open a guest's letter. */
export function takeMailAddress(
  from: Pick<Location, 'pathname' | 'search' | 'hash' | 'origin'>,
  leave: (to: string) => void,
): MailAddress | null {
  const path = from.pathname.replace(/(.)\/+$/, '$1');
  if (path === REQUEST) {
    let access = new URLSearchParams(from.hash.slice(1)).get('access')?.trim() ?? '';
    leave(path);
    try {
      if (access) sessionStorage.setItem(KEPT, access);
      else access = sessionStorage.getItem(KEPT) ?? '';
    } catch {
      // A browser that keeps nothing still shows the letter in this page.
    }
    return { origin: from.origin, access };
  }
  const hash = IN_HASH.find((one) => one === path);
  const action = hash ?? IN_SEARCH.find((one) => one === path);
  if (!action) return null;
  const token = new URLSearchParams(hash ? from.hash.slice(1) : from.search).get('token')?.trim() ?? '';
  leave(path);
  return { path: action, token };
}
