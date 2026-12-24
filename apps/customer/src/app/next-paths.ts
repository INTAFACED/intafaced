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
/** The addresses that have a page of their own in the new front. `next/places.ts` says what every other one opens there. */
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
/**
 * What a link in a mail leads to and only today's app can carry out. It opens there for everybody, without asking, and the browser keeps what it
 * remembers: whoever goes on from there gets the front they had.
 */
export const FROM_A_LINK = /^\/(confirm-email|freeze\/confirm|support\/guest|status\/(confirm|manage|unsubscribe))(\/|$)/;
/** A coin's page: `/coin/BTC`. */
export const NEXT_COIN = '/coin/';
/** One trade's page: `/deal/BTC-PERP/<its first order>`, and without that order the trade that is open there. */
export const NEXT_DEAL = /^\/deal\/[^/]+(?:\/[^/]+)?$/;

/** Whoever the server lets into the new front stays in it at every other address. The head script in `boot.ts` decides the same, before any module runs. */
export const inNext = (path: string): boolean => !FROM_A_LINK.test(path);

/** The four pages the new front is made of. One of them stands at a time, and each is a file of its own. */
export type NextPage = 'desk' | 'home' | 'phone' | 'door';
/** A screen or a window narrower than this gets the phone. */
export const NARROW = 600;
/** The page an address opens in a wide window. The head script fetches its files by this; what is drawn is said by `next/front.tsx`. */
export const pageAt = (path: string): NextPage => (DOOR_PATHS.includes(path) ? 'door' : DESK_PATHS.has(path) ? 'desk' : 'home');
