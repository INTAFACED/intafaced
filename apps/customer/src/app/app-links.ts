import type { AppTab, ShellLinks } from '@intafaced/ui/app';
import { findRoom, type Door } from './navigation';
import { DESK_PATH } from './way-in';

/**
 * The app's four places: Home, the desk, Money and the Account hub. Every screen keeps today's address until launch; only
 * its label changes.
 */
export const APP_LINKS: ShellLinks = { home: '/home', trade: DESK_PATH, money: '/money', account: '/uc/account' };

/** Every address the app's menus open: the four places, and the desk's logo menu's Help. */
export function appMenuLinks(): string[] {
  return [...Object.values(APP_LINKS), '/help'];
}

/** The tab a room lives under: Pay's rooms are money moves, and More's and the person rooms fold into the Account hub. */
export function appTab(door: Door | undefined, path: string): AppTab | undefined {
  if (door === 'Home') return 'home';
  if (door === 'Money' || door === 'Pay') return 'money';
  if (door === 'Trade') return 'trade';
  if (door === 'More') return 'account';
  return findRoom(path.split(/[?#]/)[0] ?? path)?.area === 'person' ? 'account' : undefined;
}
