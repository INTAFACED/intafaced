import type { AppTab, ShellLinks } from '@intafaced/ui/app';
import { findRoom, type Door } from './navigation';
import { DESK_PATH } from './way-in';

export const APP_LINKS: ShellLinks = { home: '/home', trade: DESK_PATH, money: '/money', account: '/uc/account' };

export function appMenuLinks(): string[] {
  return [...Object.values(APP_LINKS), '/help'];
}

export function appTab(door: Door | undefined, path: string): AppTab | undefined {
  if ((path.split(/[?#]/)[0] ?? path) === '/notifications') return undefined;
  if (door === 'Home') return 'home';
  if (door === 'Money' || door === 'Pay') return 'money';
  if (door === 'Trade') return 'trade';
  if (door === 'More') return 'account';
  const room = findRoom(path.split(/[?#]/)[0] ?? path);
  const account =
    room !== undefined &&
    (room.area === 'person' || ['/fees', '/fees/my-tier'].includes(room.path) || /^\/(help|developers)/.test(room.path));
  return account ? 'account' : undefined;
}
