import { VENUE_CANDLE_INTERVALS, type VenueCandleInterval, type VenuePastPrices } from './user-venue.js';

export interface PastBar {
  readonly openMs: number;
  readonly open: string;
  readonly high: string;
  readonly low: string;
  readonly close: string;
}

/** Waits for `work`, and no longer than this. Whatever isn't done by then goes on by itself. */
export async function atMost(ms: number, work: Promise<unknown>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    work,
    new Promise((go) => {
      timer = setTimeout(go, ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** `bars` are of one length and the oldest comes first. */
export function pastPricesOf(symbol: string, interval: VenueCandleInterval, bars: readonly PastBar[]): VenuePastPrices {
  const stepMs = VENUE_CANDLE_INTERVALS[interval] * 1000;
  const fromMs = bars[0]?.openMs ?? 0;
  return {
    symbol,
    openAt: new Date(fromMs),
    at: bars.map(({ openMs }) => (openMs - fromMs) / stepMs).join(' '),
    open: bars.map(({ open }) => open).join(' '),
    high: bars.map(({ high }) => high).join(' '),
    low: bars.map(({ low }) => low).join(' '),
    close: bars.map(({ close }) => close).join(' '),
  };
}
