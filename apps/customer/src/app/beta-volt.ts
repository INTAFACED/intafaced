import { useSyncExternalStore } from 'react';
import { hasPattern, matchPath } from './path-match';

export type BetaRooms = readonly (readonly [route: string, shown: boolean])[];
declare const __BETA_VOLT_ROOMS__: BetaRooms | undefined;

const HIDDEN_AREAS = new Set(['home', 'money', 'trade', 'pay', 'more', 'person', 'web3']);

export function betaRoomList(
  shown: readonly string[],
  routes: readonly { path: string; area: string; alias?: string; screen?: string; hidden?: boolean }[],
): BetaRooms {
  const on = new Set(shown);
  const shownWith = (room: { path: string; screen?: string; hidden?: boolean }) =>
    room.hidden === true &&
    room.screen !== undefined &&
    routes.some(
      (other) =>
        other.screen === room.screen &&
        on.has(other.path) &&
        /^\/:[A-Za-z]+$/.test(other.path.slice(room.path.length)) &&
        other.path.startsWith(`${room.path}/`),
    );
  const list = routes
    .filter((room) => !room.alias && HIDDEN_AREAS.has(room.area))
    .map((room) => [room.path, on.has(room.path) || shownWith(room)] as const);
  const known = new Set(list.map(([route]) => route));
  const aliased = routes.flatMap((room) =>
    room.alias && !known.has(room.path) && betaHides(room.alias.split('?')[0]!, list) ? [[room.path, false] as const] : [],
  );
  return [...list, ...aliased];
}

export function betaRooms(): BetaRooms | undefined {
  return typeof __BETA_VOLT_ROOMS__ === 'undefined' ? undefined : __BETA_VOLT_ROOMS__;
}

export function betaRow(path: string, list: BetaRooms | undefined = betaRooms()): BetaRooms[number] | undefined {
  return list?.find(([route]) => route === path) ?? list?.find(([route]) => hasPattern(route) && matchPath(route, path) !== undefined);
}

export function betaHides(path: string, list: BetaRooms | undefined = betaRooms()): boolean {
  const row = betaRow(path, list);
  return row !== undefined && !row[1];
}

export function betaShownHref(
  href: string,
  list: BetaRooms | undefined = betaRooms(),
  hides: (href: string) => boolean = (path) => betaHides(path.split(/[?#]/)[0] || '/', list),
): string {
  if (!list || !href.startsWith('/') || href.startsWith('//')) return href;
  const path = href.split(/[?#]/)[0] || '/';
  if (!hides(href.split('#')[0]!)) return href;
  if (!hides(path)) {
    const search = href.split('#')[0]!.split('?')[1] ?? '';
    const kept = new URLSearchParams(search);
    for (const [name, value] of new URLSearchParams(search))
      if (hides(`${path}?${new URLSearchParams([[name, value]])}`)) kept.delete(name, value);
    const rest = `${path}${kept.size ? `?${kept}` : ''}`;
    return hides(rest) ? path : rest;
  }
  const shown = new Set(list.filter(([route, on]) => on && !hasPattern(route)).map(([route]) => route));
  for (let parent = path.slice(0, path.lastIndexOf('/')); parent; parent = parent.slice(0, parent.lastIndexOf('/')))
    if (shown.has(parent) && !hides(parent)) return parent;
  return hides('/home') ? '/' : '/home';
}

export type BetaNeed = 'business' | 'venue';
/** `null`: this person's answer isn't in yet. Menus leave the room out, and a move to it keeps its whole address. */
export type BetaAccess = Readonly<Record<BetaNeed, boolean | null>>;
const NONE: BetaAccess = { business: false, venue: false };
let access: BetaAccess = { business: null, venue: null };
const followers = new Set<() => void>();
let telling = false;

export function betaAccess(): BetaAccess {
  return access;
}
export function setBetaAccess(next: Partial<BetaAccess>): void {
  const value = { ...NONE, ...next };
  if ((Object.keys(NONE) as BetaNeed[]).every((need) => value[need] === access[need])) return;
  access = value;
  if (telling) return;
  telling = true;
  queueMicrotask(() => {
    telling = false;
    for (const follower of followers) follower();
  });
}
function followBetaAccess(follower: () => void): () => void {
  followers.add(follower);
  return () => followers.delete(follower);
}
export function useFollowBetaAccess(): BetaAccess {
  return useSyncExternalStore(followBetaAccess, betaAccess, betaAccess);
}
