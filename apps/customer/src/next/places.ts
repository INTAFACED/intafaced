/** The address of every room, and the room of every address, also of those that only the app before this one had. */
import { DESK_PATHS } from '../app/desk-paths';
import { NEXT_COIN, NEXT_DEAL, NEXT_JOIN, NEXT_MY } from '../app/next-paths';
import { GROUP_CODE } from './base/invited';
import type { Room, Visit } from './base/house';
import type { NowhereId } from './base/nowhere';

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
  replay: '/replay',
  follow: '/follow',
  lab: '/lab',
  more: '/my',
};
/** The door for somebody who has no account yet. The two short ones stand in invitations that were sent out. */
const NEW = '/register';
const MAKES = new Set([NEW, '/reg', '/invite']);
/** Every page of the door, at the address it always had. */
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
/** In the room "Follow a trader" a part is an answer about one, or with this before it a copy. */
export const COPY_PART = 'copy:';
const GUID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i;
const PARTS: Readonly<Record<string, string>> = {
  'account/security': '/uc/safe',
  'account/keys': '/uc/safe/api-keys',
  'account/compromised': '/uc/safe/compromised',
  'account/freeze': '/uc/safe?at=freeze',
  'account/break': '/uc/safe?at=break',
  'agents/new': '/agents/new',
  'money/move': '/money/move',
  // The words of shared/move-ask.ts, so that an older link means the same here.
  'money/add': '/money/move?do=deposit',
  'money/send': '/money/move?do=send',
  'money/withdraw': '/money/move?do=withdraw',
};
/** What the security page opens at once. */
const SAFE_AT: ReadonlySet<string> = new Set(['compromised', 'codes', 'freeze', 'break']);
const WAY_IN = /^\/(login|register|reg|invite|findPwd|cannot-sign-in|appeal|completePasswordReset|recover-account)(\/|$)/;
const ASKED: Readonly<Record<string, string>> = { deposit: 'add', send: 'send', withdraw: 'withdraw' };

const nowhere = (part: NowhereId): Visit => ({ room: 'home', part });
/** A market in an old address: "BTC-PERP", "BTC_USDT", "btc/usdt", "btcusdt". Futures have the desk, a coin has its page. */
function marketIn(raw: string | undefined): Visit {
  let said: string;
  try {
    said = decodeURIComponent(raw ?? '').trim();
  } catch {
    return { room: 'markets' };
  }
  if (/-PERP$/i.test(said)) return { room: 'desk', market: said.replace(/^[^:]+$/, (x) => x.toUpperCase()) };
  const coin = said
    .split(/[-_/]/)[0]!
    .replace(/(?<=.)USD[CT]$/i, '')
    .toUpperCase();
  return /^[A-Z0-9]+$/.test(coin) ? { room: 'coin', part: coin } : { room: 'markets' };
}
/**
 * The addresses of the app before this one. Mails, notices, bookmarks and messages from then still carry them, so each opens the same thing
 * here, and what the app doesn't hold says so. The first that fits counts.
 */
const BEFORE: readonly (readonly [RegExp, Visit | ((rest: string | undefined) => Visit)])[] = [
  [/^\/login\//, { room: 'door' }],
  [/^\/(?:index|app|more|portfolio|trade\/positions)$/, { room: 'home' }],
  [/^\/(?:trade\/spot|trade\/analytics|charts|exchange)\/([^/]+)$/, marketIn],
  [/^\/trade\/futures\/([^/]+)$/, marketIn],
  [/^\/(?:portfolio|money\/asset|money\/balance|coin)\/([^/]+)(?:\/|$)/, marketIn],
  [/^\/trade\/(?:perp$|risk(?:\/|$))/, { room: 'desk' }],
  [/^\/(?:trade\/(?:orders|history|journal)|money\/(?:activity|pnl)|uc\/(?:entrust|record))(?:\/|$)/, { room: 'activity' }],
  [/^\/(?:trade\/account|account\/investing|uc\/(?:assets|money|recharge)|wallet|bank)(?:\/|$)/, { room: 'money' }],
  [/^\/uc\/withdraw(?:\/|$)/, { room: 'money', part: 'withdraw' }],
  [/^\/(?:trade|charts|exchange|market)(?:\/|$)/, { room: 'markets' }],
  [/^\/uc\/safe\/api-keys(?:\/|$)/, { room: 'account', part: 'keys' }],
  [/^\/uc\/safe\//, { room: 'account', part: 'security' }],
  [/^\/(?:uc\/(?:sub-accounts|order|ad)|p2p|ctc|agents|bots|verification|identbusiness|status)(?:\/|$)/, nowhere('gone')],
  [/^\/(?:account|uc|uc\/trade|view|notifications|notice|announcement)(?:\/|$)/, { room: 'account' }],
  [/^\/developers(?:\/|$)/, { room: 'account', part: 'keys' }],
  [/^\/(?:support|help|helplist|helpdetail)(?:\/|$)/, { room: 'account', part: 'support' }],
  [/^\/fees(?:\/|$)/, { room: 'more', part: 'fees' }],
];
const KEPT: ReadonlySet<string> = new Set(['protect', 'key lost', 'key taken', 'help friend', 'helped', 'hand over']);
/** What this address asks for. */
export function visitAt({ pathname, search }: Pick<Location, 'pathname' | 'search'>): Visit {
  const path = pathname.replace(/(.)\/+$/, '$1');
  if (DESK_PATHS.has(path)) {
    const params = new URLSearchParams(search);
    const market = params.get('symbol');
    const part = params.get('stop') === '1' ? 'stop' : undefined;
    return { room: 'desk', ...(market ? { market } : {}), ...(part ? { part } : {}) };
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
  if (path === PATHS.account) {
    // What a phone's camera or a friend opens: `ui/you/kept/ends.ts` makes these links, and that page reads the rest of them.
    const params = new URLSearchParams(search),
      what = params.get('kept');
    return what && KEPT.has(what) ? { room: 'account', part: `kept:${what}:${params.get('of') ?? ''}` } : { room: 'account' };
  }
  if (path === PATHS.replay) return { room: 'replay' };
  if (path === PATHS.follow) {
    // `copy`: one of their copies, by its number. The messages about it carry this address (`runPage` in svc-notify).
    const params = new URLSearchParams(search),
      look = params.get('look'),
      copy = params.get('copy');
    return { room: 'follow', ...(look ? { part: look } : copy && GUID.test(copy) ? { part: COPY_PART + copy } : {}) };
  }
  if (path === PATHS.lab) {
    // `run`: one idea that trades by itself. The messages about it carry this address (`runPage` in svc-notify).
    const params = new URLSearchParams(search),
      market = params.get('symbol'),
      run = params.get('run');
    return { room: 'lab', ...(market ? { market } : {}), ...(run && GUID.test(run) ? { part: run } : {}) };
  }
  if (path.startsWith(NEXT_JOIN)) return { room: 'more', part: `group/${path.slice(NEXT_JOIN.length)}` };
  if (path === PATHS.more) return { room: 'more' };
  if (path.startsWith(NEXT_MY)) return { room: 'more', part: path.slice(NEXT_MY.length) };
  if (path === PARTS['account/security']) {
    const at = new URLSearchParams(search).get('at');
    return { room: 'account', part: at !== null && SAFE_AT.has(at) ? at : 'security' };
  }
  if (path === PARTS['account/compromised']) return { room: 'account', part: 'compromised' };
  if (path === PATHS.door) return { room: 'door' };
  if (MAKES.has(path)) return { room: 'door', part: 'new' };
  if (path === DOORS.password) return { room: 'door', part: BACK_IN[new URLSearchParams(search).get('at') ?? ''] ?? 'password' };
  if (path === DOORS.help) return { room: 'door', part: 'help' };
  if (path === DOORS.frozen) return { room: 'door', part: 'frozen' };
  if (MAILED[path]) return { room: 'door', part: MAILED[path] };
  if (path === '/' || path === PATHS.home) return { room: 'home' };
  for (const [fits, to] of BEFORE) {
    const hit = fits.exec(path);
    if (hit) return typeof to === 'function' ? to(hit[1]) : to;
  }
  return nowhere('nothing');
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
  if (to.room === 'desk') {
    // `part`: `'stop'` opens the stop editor (`?stop=1`), any other value is a recorded trade (`base/recorded.ts`).
    const said = new URLSearchParams();
    if (to.market) said.set('symbol', to.market);
    if (to.part === 'stop') said.set('stop', '1');
    else if (to.part) said.set('recorded', to.part);
    return said.size > 0 ? `${DESK}?${said.toString()}` : DESK;
  }
  if (to.room === 'lab' && (to.market || to.part))
    return `${PATHS.lab}?${new URLSearchParams({ ...(to.market ? { symbol: to.market } : {}), ...(to.part ? { run: to.part } : {}) }).toString()}`;
  if (to.room === 'follow' && to.part?.startsWith(COPY_PART)) return `${PATHS.follow}?copy=${to.part.slice(COPY_PART.length)}`;
  if (to.room === 'follow' && to.part) return `${PATHS.follow}?${new URLSearchParams({ look: to.part }).toString()}`;
  if (to.room === 'more' && to.part) return to.part.startsWith('group/') ? NEXT_JOIN + to.part.slice(6) : NEXT_MY + to.part;
  if (to.room === 'door')
    return `${to.part === 'new' ? NEW : PATHS.door}?${new URLSearchParams({ redirect: to.part === 'account' ? PATHS.account : PATHS.home }).toString()}`;
  return PARTS[`${to.room}/${to.part ?? ''}`] ?? PATHS[to.room];
}
/** Auth policy for every room in the house. Exhaustive over `Room` so adding a room without classifying it fails compilation. */
export const ROOM_AUTH: Readonly<Record<Room, 'public' | 'private'>> = {
  desk: 'public',
  home: 'public',
  markets: 'public',
  coin: 'public',
  money: 'private',
  activity: 'private',
  results: 'private',
  journal: 'private',
  alerts: 'private',
  agents: 'public',
  developers: 'private',
  account: 'private',
  help: 'private',
  door: 'public',
  deal: 'private',
  replay: 'public',
  follow: 'public',
  lab: 'public',
  more: 'public',
};
const DRAWN: ReadonlySet<Room> = new Set<Room>([
  'desk',
  'home',
  'markets',
  'coin',
  'money',
  'activity',
  'account',
  'door',
  'deal',
  'replay',
  'follow',
  'lab',
  'more',
]);
/** Where a room really is: one that nothing here draws opens what its address opens. */
export const whereIs = (to: Visit): Visit => (DRAWN.has(to.room) ? to : visitAt(new URL(hrefOf(to), 'https://here.invalid')));
/** Whether a room holds only the signed-in person's own data. */
export const isPrivateRoom = (room: Room): boolean => ROOM_AUTH[room] === 'private';
/** The door, with the way back to where somebody is now. `new`: where an account is made. */
export const signInAt = ({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>, part?: string): string =>
  `${part === 'new' ? NEW : PATHS.door}?${new URLSearchParams({ redirect: pathname + search + hash }).toString()}`;
/**
 * Rooms that hold only what is somebody's own: whoever isn't signed in would stand in empty ones. Resolves aliases first so they obey their canonical
 * room's gate. The lab is open to everybody, and one idea at work in it is somebody's own.
 */
export const isOwn = (to: Visit): boolean =>
  isPrivateRoom(to.room) || isPrivateRoom(whereIs(to).room) || (to.room === 'lab' && to.part !== undefined);
/** The door in the place of this address, or null when it opens for anybody. */
export const doorBefore = (at: Pick<Location, 'pathname' | 'search' | 'hash'>, signedIn: boolean): string | null =>
  !signedIn && isOwn(visitAt(at)) ? signInAt(at) : null;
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
/**
 * A leader's link in one of the ways it was ever written: `#invite=` as the desk's own page had it, and `?invite=`. Null: this address is none, or it is in
 * today's way already. Somebody else's invitation to the app is longer and stays with the door.
 */
export function joinIn({ pathname, search, hash }: Pick<Location, 'pathname' | 'search' | 'hash'>): string | null {
  if (pathname.startsWith(NEXT_JOIN)) return null;
  const code = new URLSearchParams(hash.slice(1)).get('invite') ?? new URLSearchParams(search).get('invite');
  return code && GROUP_CODE.test(code) ? NEXT_JOIN + code : null;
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
/**
 * A new account begins on Home, where somebody new and somebody who trades already each find their way, when they came from the desk or Markets as these
 * open by themselves. An order they began to write (`begun`) and a market they chose keep them where they were.
 */
export const opensHome = (from: Visit, begun: boolean): boolean =>
  !begun && !from.part && (from.room === 'desk' || from.room === 'markets') && (!from.market || from.market === 'BTC-PERP');
/**
 * The room behind the door, for somebody on their way to `back`. Where they press "Sign in" in a room, that room `stands`, and stays. Whoever comes to
 * the door by its own address gets a room behind it that isn't empty without an account.
 */
export function behind(back: string | null, stands: boolean): Visit {
  const to = back !== null ? visitAt(new URL(back, 'https://here.invalid')) : null;
  return to && (stands || (to.room !== 'door' && !isPrivateRoom(to.room))) ? to : { room: 'home' };
}
