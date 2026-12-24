import { DESK_PATHS } from './desk-paths';

/**
 * The addresses the new front draws, for whoever the server lets into it. Everything else still opens in today's app, for them too. The head
 * script in `boot.ts` holds the same list, because it decides before any module runs.
 */
export const NEXT_PATHS: readonly string[] = [
  '/',
  '/login',
  '/register',
  '/reg',
  '/invite',
  '/findPwd',
  '/cannot-sign-in',
  '/appeal',
  '/completePasswordReset',
  '/recover-account',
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

export function inNext(path: string): boolean {
  const plain = path.replace(/(.)\/+$/, '$1');
  return NEXT_PATHS.includes(plain) || (plain.startsWith(NEXT_COIN) && !plain.slice(NEXT_COIN.length).includes('/'));
}
