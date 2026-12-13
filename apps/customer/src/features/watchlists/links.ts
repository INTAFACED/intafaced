export const WATCHLIST_DRAG_TYPE = 'application/x-intafaced-symbol';

export function chartHrefFor(symbol: string, workbench = 'main'): string {
  const pair = symbol.replace('/', '-');
  return `/charts/${encodeURIComponent(pair)}${workbench !== 'main' ? `?w=${encodeURIComponent(workbench)}` : ''}`;
}
