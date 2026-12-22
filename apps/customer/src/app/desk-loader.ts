export function withChartEngine<T>(load: () => Promise<T>): Promise<T> {
  if (document.documentElement.dataset.product !== 'phone')
    import('../features/trade/vendor/lightweight-charts.standalone.production.js').catch(() => {});
  return load();
}
