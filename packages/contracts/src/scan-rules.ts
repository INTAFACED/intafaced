/** What a scan may ask of every market. The scanner, its saved scans and the service that watches one with the app closed all read this list. */

/** Hours. */
export const SCAN_SPANS = [1, 4, 24] as const;
export type ScanSpan = (typeof SCAN_SPANS)[number];
/** What must have been traded in 24 hours, in dollars: under it a single order makes an extreme. */
export const SCAN_FLOORS = [0, 1e6, 1e7, 1e8] as const;
export type ScanFloor = (typeof SCAN_FLOORS)[number];
export const SCAN_GROUPS = ['crypto', 'stock', 'index', 'metal', 'commodity', 'currency'] as const;
export type ScanGroup = (typeof SCAN_GROUPS)[number];
/** `list`: the first watchlist. `held`: where they have a position. */
export const SCAN_WHICH = ['all', 'list', 'held', ...SCAN_GROUPS] as const;
export type ScanWhich = (typeof SCAN_WHICH)[number];
/** Only what is read for every market. */
export const SCAN_METRICS = [
  'strength',
  'turnover',
  'range',
  'day',
  'funding',
  'open',
  'interest',
  'btc4h',
  'volumeChange',
  'rsi',
] as const;
export type ScanMetric = (typeof SCAN_METRICS)[number];
export const SCAN_WAYS = ['least', 'most', 'above', 'below'] as const;
export interface ScanCondition {
  of: ScanMetric;
  way: (typeof SCAN_WAYS)[number];
  /** As it is typed: 2 is 2%, 2× or $2M. */
  than: number;
}
export const SCAN_MOST = 100_000;
/** Rising volume is a yes or no, never an amount. */
export const isScanCondition = ({ of, way, than }: ScanCondition): boolean =>
  Math.abs(than) <= SCAN_MOST && (of !== 'volumeChange' || (than === 0 && way === 'above'));
export interface ScanAsk {
  span: ScanSpan;
  which: ScanWhich;
  floor: ScanFloor;
  when: readonly ScanCondition[];
}
