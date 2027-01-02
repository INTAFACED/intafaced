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

type Texts = Pick<VenuePastPrices, 'at' | 'open' | 'high' | 'low' | 'close'>;

/** The text of a market's closed bars, and the very bars it was made of. */
interface Closed extends Texts {
  readonly bars: readonly PastBar[];
}

/** 175 markets in two steps, about 7 MB. What was asked for longest ago is let go of first. */
const MOST_KEPT_BARS = 150_000;
const kept = new Map<string, Closed>();
let keptBars = 0;

function textsOf(bars: readonly PastBar[], fromMs: number, stepMs: number): Texts {
  return {
    at: bars.map(({ openMs }) => (openMs - fromMs) / stepMs).join(' '),
    open: bars.map(({ open }) => open).join(' '),
    high: bars.map(({ high }) => high).join(' '),
    low: bars.map(({ low }) => low).join(' '),
    close: bars.map(({ close }) => close).join(' '),
  };
}

/** Whether `closed` was made of these bars without the last. A bar that changes is another object, so the same object says the same. */
function isOf(closed: Closed, bars: readonly PastBar[]): boolean {
  const { length } = closed.bars;
  if (length !== bars.length - 1) return false;
  for (let i = 0; i < length; i += 1) if (closed.bars[i] !== bars[i]) return false;
  return true;
}

/** The text of all bars but the last, made once for as long as they stay the same. */
function closedOf(key: string, bars: readonly PastBar[], textOf: (closed: readonly PastBar[]) => Texts): Texts {
  const known = kept.get(key);
  if (known) kept.delete(key);
  if (known && isOf(known, bars)) {
    kept.set(key, known);
    return known;
  }
  const own = bars.slice(0, -1);
  const closed = { ...textOf(own), bars: own };
  kept.set(key, closed);
  keptBars += own.length - (known?.bars.length ?? 0);
  for (const [oldest, { bars: gone }] of kept) {
    if (keptBars <= MOST_KEPT_BARS) break;
    kept.delete(oldest);
    keptBars -= gone.length;
  }
  return closed;
}

/** `bars` are of one length and the oldest comes first. Closed ones never change, so only the text of the last one is made anew each time. */
export function pastPricesOf(symbol: string, interval: VenueCandleInterval, bars: readonly PastBar[]): VenuePastPrices {
  const stepMs = VENUE_CANDLE_INTERVALS[interval] * 1000;
  const fromMs = bars[0]?.openMs ?? 0;
  const openAt = new Date(fromMs);
  const last = bars.at(-1);
  if (!last || bars.length === 1) return { symbol, openAt, ...textsOf(bars, fromMs, stepMs) };
  const closed = closedOf(`${symbol} ${interval} ${bars.length}`, bars, (own) => textsOf(own, fromMs, stepMs));
  return {
    symbol,
    openAt,
    at: `${closed.at} ${(last.openMs - fromMs) / stepMs}`,
    open: `${closed.open} ${last.open}`,
    high: `${closed.high} ${last.high}`,
    low: `${closed.low} ${last.low}`,
    close: `${closed.close} ${last.close}`,
  };
}
