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
  return { room: 'home' };
}

export function hrefOf(to: Visit): string {
  if (to.room === 'coin') return to.part ? NEXT_COIN + encodeURIComponent(to.part) : PATHS.home;
  if (to.room === 'desk') return to.market ? `${DESK}?${new URLSearchParams({ symbol: to.market }).toString()}` : DESK;
  if (to.room === 'door')
    return `${PATHS.door}?${new URLSearchParams({ redirect: to.part === 'account' ? PATHS.account : PATHS.home }).toString()}`;
  return PARTS[`${to.room}/${to.part ?? ''}`] ?? PATHS[to.room];
}
/** Whether the new front draws it. */
export const drawn = (to: Visit): boolean => inNext(hrefOf(to).split('?')[0]!);
