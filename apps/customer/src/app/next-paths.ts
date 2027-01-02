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
/** The addresses that have a page of their own. `next/places.ts` says what every other one opens. */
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
  '/replay',
  '/follow',
  '/lab',
  '/my',
  ...DESK_PATHS,
];
/** A coin's page: `/coin/BTC`. */
export const NEXT_COIN = '/coin/';
/** The later rooms, each at its own name: `/my/card`, and a part of it: `/my/card/limits`. */
export const NEXT_MY = '/my/';
/** A leader's link into their trading group: `/join/<its code>`. */
export const NEXT_JOIN = '/join/';
/** One trade's page: `/deal/BTC-PERP/<its first order>`, and without that order the trade that is open there. */
export const NEXT_DEAL = /^\/deal\/[^/]+(?:\/[^/]+)?$/;

/** The manual: `/manual/leverage`. It opens without an account, and no page of the app is fetched ahead for it. */
export const MANUAL = /^\/manual(?:\/|$)/;
/** Two pages for anybody, which need nothing of the app: whether everything works, and what protects people here. A mail's own links lie behind `/status/`. */
export const OPEN_PAGES = /^\/(?:status|security)\/?$/;

/** The four pages the app is made of. One of them stands at a time, and each is a file of its own. */
export type NextPage = 'desk' | 'home' | 'phone' | 'door';
/** A screen or a window narrower than this gets the phone. */
export const NARROW = 600;
/** The page an address opens in a wide window. The head script fetches its files by this; what is drawn is said by `next/front.tsx`. */
export function pageAt(address: string): NextPage {
  const path = address.replace(/(.)\/+$/, '$1');
  return DOOR_PATHS.includes(path) ? 'door' : DESK_PATHS.has(path) ? 'desk' : 'home';
}
