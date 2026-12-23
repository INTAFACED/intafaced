import { betaRooms } from './beta-volt';
import type { Door, Room } from './rooms/room';
import { publicRooms } from './rooms/public';
import { homeRooms } from './rooms/home';
import { moneyRooms } from './rooms/money';
import { tradeRooms } from './rooms/trade';
import { payRooms } from './rooms/pay';
import { moreRooms } from './rooms/more';
import { personRooms } from './rooms/person';
import { web3Rooms } from './rooms/web3';
import { goneRoomAt, goneRoomUnder, goneRooms } from './gone-rooms';

export type { Door, Room } from './rooms/room';

export const rooms: readonly Room[] = [
  ...publicRooms,
  ...homeRooms,
  ...moneyRooms,
  ...tradeRooms,
  ...payRooms,
  ...moreRooms,
  ...personRooms,
  ...web3Rooms,
];

function lookUp(path: string, left?: readonly Room[]): Room | undefined {
  return (
    rooms.find((room) => room.path === path) ??
    goneRoomAt(path, left) ??
    rooms.filter((room) => hasPattern(room.path)).find((room) => matchPath(room.path, path) !== undefined) ??
    goneRoomUnder(path, left)
  );
}
export const findRoom = (path: string): Room | undefined => lookUp(path);
/** What an address opens. Unlike `findRoom`, it knows the rooms that left in every build. */
export const roomAtAddress = (path: string): Room | undefined => lookUp(path, goneRooms);

export function normalizePair(value: string): string {
  let decoded = value;
  try {
    decoded = decodeURIComponent(value);
  } catch {}
  return decoded.replace(/[_/]/g, '-').toUpperCase();
}
const aliasParameter = /:([A-Za-z][A-Za-z0-9]*)/g;
export function resolveAlias(room: Room, path: string, search = '', alias = room.alias): string | undefined {
  if (!alias) return undefined;
  const params = matchPath(room.path, path) ?? {};
  const fill = (text: string, encode: boolean) =>
    text.replace(aliasParameter, (whole, name: string) => {
      const value = params[name];
      if (value === undefined) return whole;
      const shaped = name === 'pair' ? normalizePair(value) : value;
      return encode ? encodeURIComponent(shaped) : shaped;
    });
  const [aliasPath = '/', aliasQuery = ''] = alias.split('?');
  const targetPath = fill(aliasPath, false);
  const query = new URLSearchParams(search);
  for (const [key, value] of new URLSearchParams(fill(aliasQuery, true))) query.set(key, value);
  const text = query.toString();
  return text ? `${targetPath}?${text}` : targetPath;
}
export function opensInPlace(href: string): string | undefined {
  const path = href.split('?')[0] || '/';
  const room = findRoom(path);
  return room?.inPlace ? resolveAlias(room, path, href.slice(path.length)) : undefined;
}
function roomHref(candidate: string | null | undefined, refused: readonly Room['area'][]): string | undefined {
  if (!candidate || !candidate.startsWith('/') || candidate.startsWith('//') || candidate.includes('\\')) return undefined;
  try {
    const url = new URL(candidate, 'https://intafaced.invalid');
    const room = findRoom(url.pathname);
    return room && !refused.includes(room.area) ? `${url.pathname}${url.search}` : undefined;
  } catch {
    return undefined;
  }
}
export function customerRoomHref(candidate: string | null | undefined): string | undefined {
  return roomHref(candidate, ['web3']);
}
export function inboxRoomHref(candidate: string | null | undefined): string | undefined {
  return roomHref(candidate, []);
}
export function isSignInDestination(room: Room): boolean {
  return room.area === 'public' ? room.returnAfterSignIn === true : room.area !== 'web3';
}

export function safeReturnTo(candidate: string | null | undefined): string {
  const href = customerRoomHref(candidate);
  const room = href ? findRoom(href.split('?')[0] ?? '') : undefined;
  if (!href || !room || !isSignInDestination(room)) return '/home';
  const url = new URL(candidate!, 'https://intafaced.invalid');
  return url.origin === 'https://intafaced.invalid' && !url.username && !url.password ? `${href}${url.hash}` : '/home';
}
export function roomTitle(room: Room, locale: UiLocale = currentPreferences().language): string {
  return navigationCopy.forLocale(locale).t(room.title);
}
export function roomDescription(room: Room, locale: UiLocale = currentPreferences().language): string {
  return navigationCopy.forLocale(locale).t(room.description);
}
/** Whether this word is part of the page's own name, in the person's language or in English. */
export function roomNamed(room: Room, word: string, locale: UiLocale = currentPreferences().language): boolean {
  return `${room.title} ${roomTitle(room, locale)}`.toLowerCase().split(/\s+/).includes(word.toLowerCase());
}
export function roomPath(room: Room, locale: UiLocale = currentPreferences().language): string | undefined {
  const door = room.door ?? (room.area === 'web3' ? 'More' : undefined);
  return door ? `${doorLabel(door, locale)} > ${roomTitle(room, locale)}` : undefined;
}

export function doorLabel(door: Door, locale: UiLocale = currentPreferences().language): string {
  return navigationCopy.forLocale(locale).t(door);
}
const publicSearchable = new Set(['/help', '/status', '/notice', '/fees', '/app', '/developers']);
export function searchRooms(query: string, mode: 'Personal' | 'Business', locale: UiLocale = currentPreferences().language): Room[] {
  const words = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const whole = words.join(' ');
  const rank = (room: Room): number => {
    const titles = [room.title, roomTitle(room, locale)].map((title) => title.toLowerCase());
    if (titles.some((title) => title === whole)) return 0;
    if (titles.some((title) => title.startsWith(whole))) return 1;
    if (titles.some((title) => words.every((word) => title.includes(word)))) return 2;
    return 3;
  };
  const found = rooms.filter(
    (room) =>
      !room.hidden &&
      (!room.alias || room.searchable === true) &&
      (room.area !== 'public' || publicSearchable.has(room.path)) &&
      !isHiddenPath(room.path) &&
      (!room.business || mode === 'Business') &&
      words.every((word) =>
        `${room.title} ${room.description} ${room.door ?? ''} ${roomTitle(room, locale)} ${roomDescription(room, locale)} ${room.door ? doorLabel(room.door, locale) : ''}`
          .toLowerCase()
          .includes(word),
      ),
  );
  return words.length
    ? found
        .map((room) => ({ room, rank: rank(room) }))
        .sort((a, b) => a.rank - b.rank)
        .map(({ room }) => room)
    : found;
}

export const defaultDeskPair = 'BTC-USDT';
export const spotMenuHref = betaRooms() ? '/trade/spot' : `/trade/spot/${defaultDeskPair}`;

const MENU_SPOT_KEY = 'if.menuSpot';

export function markMenuSpotNavigation(): void {
  try {
    sessionStorage.setItem(MENU_SPOT_KEY, '1');
  } catch {}
}

export function consumeMenuSpotNavigation(): boolean {
  try {
    const marked = sessionStorage.getItem(MENU_SPOT_KEY) === '1';
    if (marked) sessionStorage.removeItem(MENU_SPOT_KEY);
    return marked;
  } catch {
    return false;
  }
}
export function deskPairLabel(path: string): string | null {
  const match = /^\/(?:trade\/spot|exchange)\/([^/]+)$/.exec(path);
  return match ? normalizePair(match[1]!).replace('-', '/') : null;
}
export function coinHref(asset: string): string {
  return `/coin/${encodeURIComponent(asset)}`;
}
import { navigationCopy } from './navigation-copy';
import { currentPreferences } from '../shared/preferences';
import type { UiLocale } from '../shared/i18n';
import { isHiddenPath } from './feature-registry';
import { hasPattern, matchPath } from './path-match';
