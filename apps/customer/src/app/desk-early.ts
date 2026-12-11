import { DESK_PATHS } from './desk-paths';

export function startDeskEarly(pathname: string, load: () => Promise<unknown>): boolean {
  if (!DESK_PATHS.has(pathname)) return false;
  load().catch(() => {});
  return true;
}

startDeskEarly(location.pathname, () => import('../features/trade/screen/futures'));
