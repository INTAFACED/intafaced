/** The address of every room, and the room of every address. A room the new front doesn't draw yet has its page in today's app. */
import { DESK_PATHS } from '../app/desk-paths';
import { inNext, NEXT_COIN, NEXT_DEAL } from '../app/next-paths';
import type { Room, Visit } from './base/house';

const DESK = '/trade/futures';
const PATHS: Readonly<Record<Exclude<Room, 'coin' | 'deal'>, string>> = {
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
/** The door for somebody who has no account yet. The two short ones stand in invitations that were sent out. */
const NEW = '/register';
const MAKES = new Set([NEW, '/reg', '/invite']);
/** Every page of the door, at the address it has in today's app. */
const DOORS: Readonly<Record<string, string>> = {
  new: NEW,
  help: '/cannot-sign-in',
  password: '/findPwd',
  handle: '/findPwd?at=handle',
  'second step': '/findPwd?at=second-step',
  write: '/findPwd?at=locked-out',
  frozen: '/appeal',
};
/** What a link in a mail opens. The door takes what it brings out of the address. */
const MAILED: Readonly<Record<string, string>> = { '/completePasswordReset': 'password', '/recover-account': 'help' };
const BACK_IN: Readonly<Record<string, string>> = {
  handle: 'handle',
  'second-step': 'second step',
  'locked-out': 'write',
  appeal: 'frozen',
  'recovery-link': 'help',
};
const GUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const PARTS: Readonly<Record<string, string>> = {
  'account/security': '/uc/safe',
  'account/compromised': '/uc/safe/compromised',
  'agents/new': '/agents/new',
  'money/move': '/money/move',
  // The words of shared/move-ask.ts, so that a link from today's app means the same here.
  'money/add': '/money/move?do=deposit',
  'money/send': '/money/move?do=send',
  'money/withdraw': '/money/move?do=withdraw',
};
const WAY_IN = /^\/(login|register|reg|invite|findPwd|cannot-sign-in|appeal|completePasswordReset|recover-account)(\/|$)/;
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
  if (NEXT_DEAL.test(path)) {
    try {
      const [market, part] = path.split('/').slice(2).map(decodeURIComponent);
      return { room: 'deal', market: market!, ...(part ? { part } : {}) };
    } catch {
      return { room: 'home' };
    }
  }
  if (path === PATHS.markets) return { room: 'markets' };
  if (path === PATHS.money) return { room: 'money' };
  if (path === PARTS['money/move']) return { room: 'money', part: ASKED[new URLSearchParams(search).get('do') ?? ''] ?? 'move' };
  if (path === PATHS.activity) return { room: 'activity' };
  if (path === PATHS.account) return { room: 'account' };
  if (path === PARTS['account/security'])
    return { room: 'account', part: new URLSearchParams(search).get('at') === 'compromised' ? 'compromised' : 'security' };
  if (path === PARTS['account/compromised']) return { room: 'account', part: 'compromised' };
  if (path === PATHS.door) return { room: 'door' };
  if (MAKES.has(path)) return { room: 'door', part: 'new' };
  if (path === DOORS.password) return { room: 'door', part: BACK_IN[new URLSearchParams(search).get('at') ?? ''] ?? 'password' };
  if (path === DOORS.help) return { room: 'door', part: 'help' };
  if (path === DOORS.frozen) return { room: 'door', part: 'frozen' };
  if (MAILED[path]) return { room: 'door', part: MAILED[path] };
  return { room: 'home' };
}

export function hrefOf(to: Visit): string {
  if (to.room === 'coin') return to.part ? NEXT_COIN + encodeURIComponent(to.part) : PATHS.home;
  if (to.room === 'deal')
    return to.market
      ? `/deal/${[to.market, to.part]
          .flatMap((x) => x ?? [])
          .map(encodeURIComponent)
          .join('/')}`
      : PATHS.home;
  if (to.room === 'desk') return to.market ? `${DESK}?${new URLSearchParams({ symbol: to.market }).toString()}` : DESK;
  if (to.room === 'door')
    return `${to.part === 'new' ? NEW : PATHS.door}?${new URLSearchParams({ redirect: to.part === 'account' ? PATHS.account : PATHS.home }).toString()}`;
  return PARTS[`${to.room}/${to.part ?? ''}`] ?? PATHS[to.room];
}
/** The door, with the way back to where somebody is now. */
export const signInAt = ({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>): string =>
  `${PATHS.door}?${new URLSearchParams({ redirect: pathname + search + hash }).toString()}`;
/** The door in the place of this address, or null when it opens for anybody: the account's own rooms are empty for somebody who isn't signed in. */
export const doorBefore = (at: Pick<Location, 'pathname' | 'search' | 'hash'>, signedIn: boolean): string | null =>
  !signedIn && visitAt(at).room === 'account' ? signInAt(at) : null;
/** Another page of the door; none is signing in. Where they were going, or `going` from now on, and who invited them stays in its address. */
export function otherDoor(part: string | undefined, { pathname, search }: Pick<Location, 'pathname' | 'search'>, going?: string): string {
  const to = (part && DOORS[part]) || PATHS.door,
    [path, asked] = to.split('?'),
    said = new URLSearchParams(asked),
    back = going ?? new URLSearchParams(search).get('redirect'),
    invite = inviteIn({ pathname, search });
  if (back) said.set('redirect', back);
  if (invite) said.set('invite', invite);
  return said.size > 0 ? `${path}?${said.toString()}` : path!;
}
/** The invitation in this address, or null. */
export function inviteIn({ pathname, search }: Pick<Location, 'pathname' | 'search'>): string | null {
  const said = new URLSearchParams(search),
    token = said.get('invite') ?? (pathname.startsWith(NEW) ? said.get('token') : null);
  return token && GUID.test(token) ? token : null;
}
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
/** Rooms that hold something for somebody nobody knows yet. */
const OPEN: ReadonlySet<Room> = new Set(['home', 'markets', 'coin']);
/**
 * The room behind the door, for somebody on their way to `back`. Where they press "Sign in" in a room, that room `stands`, and stays. Whoever comes to
 * the door by its own address gets a room behind it that isn't empty without an account.
 */
export function behind(back: string | null, stands: boolean): Visit {
  const to = back !== null && drawnAt(back) ? visitAt(new URL(back, 'https://here.invalid')) : null;
  return to && to.room !== 'desk' && (stands || OPEN.has(to.room)) ? to : { room: 'home' };
}
/** Whether the new front draws it. */
export const drawnAt = (href: string): boolean => inNext(href.split(/[?#]/)[0]!);
export const drawn = (to: Visit): boolean => drawnAt(hrefOf(to));
