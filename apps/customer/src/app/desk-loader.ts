export function withChartEngine<T>(load: () => Promise<T>): Promise<T> {
  import('../features/trade/vendor/lightweight-charts.standalone.production.js').catch(() => {});
  return load();
}

export const loadDesk = () => withChartEngine(() => import('../features/trade/screen/futures'));
