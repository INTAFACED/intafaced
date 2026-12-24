import { DESK_PATHS } from './desk-paths';

/** Its ways in: signing in, making an account, and getting back into one. */
const DOOR_PATHS: readonly string[] = [
  '/login',
  '/register',
  '/reg',
  '/invite',
  '/findPwd',
  '/cannot-sign-in',
  '/appeal',
  '/completePasswordReset',
  '/recover-account',
];
/**
 * The addresses the new front draws, for whoever the server lets into it. Everything else still opens in today's app, for them too. The head
 * script in `boot.ts` holds the same list, because it decides before any module runs.
 */
export const NEXT_PATHS: readonly string[] = [
  '/',
  ...DOOR_PATHS,
  '/home',
  '/trade',
  '/money',
  '/money/move',
  '/money/activity',
  '/uc/account',
  '/uc/safe',
  '/uc/safe/compromised',
  ...DESK_PATHS,
];
/** A coin's page: `/coin/BTC`. */
export const NEXT_COIN = '/coin/';
/** One trade's page: `/deal/BTC-PERP/<its first order>`, and without that order the trade that is open there. */
export const NEXT_DEAL = /^\/deal\/[^/]+(?:\/[^/]+)?$/;

export function inNext(path: string): boolean {
  const plain = path.replace(/(.)\/+$/, '$1');
  const coin = plain.startsWith(NEXT_COIN) && !plain.slice(NEXT_COIN.length).includes('/');
  return NEXT_PATHS.includes(plain) || coin || NEXT_DEAL.test(plain);
}

/** The four pages the new front is made of. One of them stands at a time, and each is a file of its own. */
export type NextPage = 'desk' | 'home' | 'phone' | 'door';
/** A screen or a window narrower than this gets the phone. */
export const NARROW = 600;
/** The page an address opens in a wide window. The head script fetches its files by this; what is drawn is said by `next/front.tsx`. */
export const pageAt = (path: string): NextPage => (DOOR_PATHS.includes(path) ? 'door' : DESK_PATHS.has(path) ? 'desk' : 'home');
