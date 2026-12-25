import type { Timeframe } from './types';

export const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export const TIMEFRAME_MS: Readonly<Record<Timeframe, number>> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': HOUR_MS,
  '4h': 4 * HOUR_MS,
  '1d': DAY_MS,
};
