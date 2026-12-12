import type { AppTab, ShellLinks } from '@intafaced/ui/app';
import { findRoom, type Door } from './navigation';
import { DESK_PATH } from './way-in';

export const APP_LINKS: ShellLinks = { home: '/home', trade: DESK_PATH, money: '/money', account: '/uc/account' };

export function appMenuLinks(): string[] {
  return [...Object.values(APP_LINKS), '/help'];
}

export function appTab(door: Door | undefined, path: string): AppTab | undefined {
  if (door === 'Home') return 'home';
  if (door === 'Money' || door === 'Pay') return 'money';
  if (door === 'Trade') return 'trade';
  if (door === 'More') return 'account';
  const room = findRoom(path.split(/[?#]/)[0] ?? path);
  const fromAccount = room?.path === '/fees' || room?.path === '/fees/my-tier' || room?.path.startsWith('/help');
  return room?.area === 'person' || fromAccount ? 'account' : undefined;
}
