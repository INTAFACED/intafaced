/**
 * The chart intervals the desk and the charts page offer. Plain values, kept apart from both features so neither reads
 * them through the other's entry while that entry is still loading.
 */
export const CHART_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
export const MORE_INTERVALS = ['3m', '30m', '2h', '6h', '12h', '1w'] as const;
export type ChartInterval = (typeof CHART_INTERVALS)[number] | (typeof MORE_INTERVALS)[number];
