/** The address of every room, and the room of every address. A room the new front doesn't draw yet has its page in today's app. */
import { DESK_PATHS } from '../app/desk-paths';
import { inNext, NEXT_COIN } from '../app/next-paths';
import type { Room, Visit } from './base/house';

const DESK = '/trade/futures';
const PATHS: Readonly<Record<Exclude<Room, 'coin'>, string>> = {
  desk: DESK,
  home: '/home',
  markets: '/trade',
  money: '/money',
  activity: '/money/activity',
  results: '/money/pnl',
  journal: '/trade/journal',
  alerts: '/notifications',
  agents: '/agents',
  developers: '/developers',
  account: '/uc/account',
  help: '/help',
  door: '/login',
};
const PARTS: Readonly<Record<string, string>> = {
  'account/security': '/uc/safe',
  'agents/new': '/agents/new',
  'money/move': '/money/move',
  // The words of shared/move-ask.ts, so that a link from today's app means the same here.
  'money/add': '/money/move?do=deposit',
  'money/send': '/money/move?do=send',
  'money/withdraw': '/money/move?do=withdraw',
};
const WAY_IN = /^\/(login|register|reg|invite|findPwd|cannot-sign-in|appeal)(\/|$)/;
const ASKED: Readonly<Record<string, string>> = { deposit: 'add', send: 'send', withdraw: 'withdraw' };

/** What this address asks for, in the same words as today's app: both open the same thing. */
export function visitAt({ pathname, search }: Pick<Location, 'pathname' | 'search'>): Visit {
  const path = pathname.replace(/(.)\/+$/, '$1');
  if (DESK_PATHS.has(path)) {
    const market = new URLSearchParams(search).get('symbol');
    return { room: 'desk', ...(market ? { market } : {}) };
  }
  if (path.startsWith(NEXT_COIN)) {
    try {
      return { room: 'coin', part: decodeURIComponent(path.slice(NEXT_COIN.length)) };
    } catch {
      return { room: 'home' };
    }
  }
  if (path === PATHS.markets) return { room: 'markets' };
  if (path === PATHS.money) return { room: 'money' };
  if (path === PARTS['money/move']) return { room: 'money', part: ASKED[new URLSearchParams(search).get('do') ?? ''] ?? 'move' };
  if (path === PATHS.activity) return { room: 'activity' };
  if (path === PATHS.door) return { room: 'door' };
  return { room: 'home' };
}

export function hrefOf(to: Visit): string {
  if (to.room === 'coin') return to.part ? NEXT_COIN + encodeURIComponent(to.part) : PATHS.home;
  if (to.room === 'desk') return to.market ? `${DESK}?${new URLSearchParams({ symbol: to.market }).toString()}` : DESK;
  if (to.room === 'door') return `${PATHS.door}?${new URLSearchParams({ redirect: PATHS.home }).toString()}`;
  return PARTS[`${to.room}/${to.part ?? ''}`] ?? PATHS[to.room];
}
/** The door, with the way back to where somebody is now. */
export const signInAt = ({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>): string =>
  `${PATHS.door}?${new URLSearchParams({ redirect: pathname + search + hash }).toString()}`;
/** Where the door leads back to: a page of this app that isn't itself a way in, or null. Anything else in the address is somebody else's idea. */
export function backFrom({ search, origin }: Pick<Location, 'search' | 'origin'>): string | null {
  const asked = new URLSearchParams(search).get('redirect');
  if (!asked?.startsWith('/')) return null;
  try {
    const to = new URL(asked, origin),
      way = to.pathname + to.search + to.hash;
    // "/.//elsewhere" is a path here, and once its dot is gone, the name of somebody else's site.
    if (to.origin !== origin || new URL(way, origin).origin !== origin || WAY_IN.test(to.pathname)) return null;
    return way;
  } catch {
    return null;
  }
}
/** Whether the new front draws it. */
export const drawnAt = (href: string): boolean => inNext(href.split(/[?#]/)[0]!);
export const drawn = (to: Visit): boolean => drawnAt(hrefOf(to));
