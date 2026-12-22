import { DESK_PATHS } from './desk-paths';

export function withChartEngine<T>(load: () => Promise<T>): Promise<T> {
  import('../features/trade/vendor/lightweight-charts.standalone.production.js').catch(() => {});
  return load();
}

export const loadDesk = () => withChartEngine(() => import('../features/trade/screen/futures'));

function startDeskEarly(pathname: string, load: () => Promise<unknown>): boolean {
  if (!DESK_PATHS.has(pathname)) return false;
  load().catch(() => {});
  return true;
}

startDeskEarly(location.pathname, loadDesk);
