import { DESK_PATHS } from './desk-paths';

/**
 * The desk's own files, asked for as the app's script starts to run: main.tsx imports this first, so on the desk's
 * addresses its screen (screens.ts, 'trade/futures') and every file it needs start downloading while the rest of the
 * app's script runs, instead of once it has run, when the router first asks for the screen. The router's own ask then
 * finds them on the way or already here. Anywhere else it asks for nothing.
 */
export function startDeskEarly(pathname: string, load: () => Promise<unknown>): boolean {
  if (!DESK_PATHS.has(pathname)) return false;
  // A failed early ask changes nothing: the router asks again and shows its own error.
  load().catch(() => {});
  return true;
}

startDeskEarly(location.pathname, () => import('../features/trade/screen/futures'));
