let used: object | null = null;
const shown = new Set<object>();

export function joinCharts(chart: object): () => void {
  shown.add(chart);
  return () => {
    shown.delete(chart);
    if (used === chart) used = null;
  };
}

export function takeChart(chart: object): void {
  used = chart;
}

export function isChartInUse(chart: object): boolean {
  return used === null ? shown.values().next().value === chart : used === chart;
}
