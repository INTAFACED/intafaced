import type { AppTab, ShellLinks } from '@intafaced/ui/app';
import { findRoom, type Door } from './navigation';
import { DESK_PATH } from './way-in';

export const APP_LINKS: ShellLinks = { home: '/home', trade: DESK_PATH, money: '/money', account: '/uc/account' };

export function appMenuLinks(): string[] {
  return [...Object.values(APP_LINKS), '/help'];
}

const UNDER_ACCOUNT = ['/help', '/helpdetail', '/helplist', '/developers', '/status', '/fees', '/support'];
const under = (pathname: string, roots: readonly string[]) => roots.some((r) => pathname === r || pathname.startsWith(`${r}/`));

export function appTab(door: Door | undefined, path: string): AppTab | undefined {
  const pathname = path.split(/[?#]/)[0] ?? path;
  if (under(pathname, ['/notifications'])) return undefined;
  if (under(pathname, ['/coin'])) return 'home';
  if (under(pathname, ['/wallet'])) return 'money';
  if (door === 'Home') return 'home';
  if (door === 'Money' || door === 'Pay') return 'money';
  if (door === 'Trade') return 'trade';
  if (door === 'More') return 'account';
  if (under(pathname, UNDER_ACCOUNT)) return 'account';
  const room = findRoom(pathname);
  const account =
    room !== undefined &&
    (room.area === 'person' || ['/fees', '/fees/my-tier'].includes(room.path) || /^\/(help|developers)/.test(room.path));
  return account ? 'account' : undefined;
}
