import { add, compare, div, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type {
  ReplayCandle,
  ReplayEvent,
  ReplayMarketCandles,
  ReplayPlatformFees,
  ReplayScenarioPublic,
  ReplaySourceKind,
  VenueMarginMode,
} from '@intafaced/venue-contracts';
import type { ListedCoin, PracticeMarket } from '../market.js';
import { practiceMarket, symbolOf } from '../market.js';

export interface ReplayInitialPosition {
  readonly symbol: string;
  /** Signed size: positive for long, negative for short. */
  readonly size: Amount;
  /** Signed open cost: positive for long, negative for short (value at entry). */
  readonly cost: Amount;
  /** Isolated margin allocated to this position; ZERO on cross. */
  readonly margin: Amount;
  readonly leverage: number;
  readonly marginMode: VenueMarginMode;
}

export interface ReplayInitialOrder {
  readonly id: string;
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly kind: 'limit' | 'stop' | 'target';
  readonly orderType?: 'limit' | 'market';
  readonly price: Amount;
  readonly triggerPrice: Amount | null;
  readonly size: Amount;
  readonly reduceOnly: boolean;
  /** Our own part that this order was placed with. */
  readonly platformFeeBps?: Amount;
  /** Seeded parent entry order ID when this exit is still waiting for that resting entry to fill at T0. */
  readonly parentId?: string;
}

export interface ReplayStepQuote {
  readonly coin: string;
  readonly symbol: string;
  readonly mark: Amount;
  readonly oracle: Amount;
  readonly bid: Amount;
  readonly ask: Amount;
}

export interface ReplayStep {
  readonly atMs: number;
  readonly quotes: readonly ReplayStepQuote[];
  /** Only between consecutive points of the SAME modeled minute. Never bridge an opening gap or a captured tape. */
  readonly withinCandle?: true;
}

export interface ReplayFundingRate {
  readonly coin: string;
  readonly timeMs: number;
  readonly rate: Amount;
}

/** Server-only full scenario holding both pre-T0 context and hidden post-T0 market tape. */
export interface ReplayScenarioInternal {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly source: ReplaySourceKind;
  readonly address: string | null;
  readonly tradeScoped?: boolean;
  readonly partialSearch?: boolean;
  readonly startMs: number;
  readonly endMs: number;
  readonly primaryMarket: string;
  readonly listedCoins: readonly ListedCoin[];
  readonly leadCandles: readonly ReplayMarketCandles[];
  readonly revealedCandles: readonly ReplayMarketCandles[];
  readonly steps: readonly ReplayStep[];
  readonly fundingRates: readonly ReplayFundingRate[];
  readonly initialCash: Amount;
  readonly initialPositions: readonly ReplayInitialPosition[];
  readonly initialOrders: readonly ReplayInitialOrder[];
  readonly ordersWhole?: boolean;
  readonly volume14d: Amount;
  /** Our own part of each fee. Absent: the account trades on the real exchange itself, and pays only that. */
  readonly platformFees?: ReplayPlatformFees;
  /** Selection result stays private until the run ends. */
  readonly selectionNote?: string;
  readonly traderChangeBeforeFunding?: Amount;
  readonly actualEvents: readonly ReplayEvent[];
  readonly gaps: readonly string[];
}

export const TEN_MINUTES_MS = 10 * 60_000;
export const MINUTE_MS = 60_000;

/** Snaps an exact Amount down to the nearest multiple of `step`. */
export function downToStep(amount: Amount, step: Amount): Amount {
  if (step <= ZERO) return amount;
  const rem = amount % step;
  return amount - (rem < ZERO ? rem + step : rem);
}

/** Deterministic bid/ask around a mark price aligned strictly to the market's tick size. */
export function syntheticBookAt(mark: Amount, tick: Amount): { readonly mark: Amount; readonly bid: Amount; readonly ask: Amount } {
  const snapped = downToStep(mark, tick);
  const safe = snapped > ZERO ? snapped : tick;
  // A candle can be more precise than a valid limit order. Keep its mark separate.
  const bid = snapVenuePrice(safe, tick);
  return { mark: safe, bid, ask: snapVenuePrice(add(bid, tick), tick, 'ceil') };
}

/**
 * Expands 1-minute OHLCV candles across [startMs, endMs] into 4 deterministic sub-steps per minute:
 *   +0s  open
 *   +15s first extreme (low if bullish bar, high if bearish bar)
 *   +40s second extreme (high if bullish bar, low if bearish bar)
 *   +59s close
 * This guarantees intra-minute highs and lows trigger stops and liquidations deterministically
 * and yields 40 smooth frames for 10-second playback.
 */
export function buildStepsFromCandles(args: {
  readonly coins: readonly ListedCoin[];
  readonly tenMinCandles: readonly ReplayMarketCandles[];
  readonly startMs: number;
  readonly endMs: number;
}): readonly ReplayStep[] {
  const { coins, tenMinCandles, startMs, endMs } = args;
  const marketBySymbol = new Map<string, PracticeMarket>(coins.map((c) => [symbolOf(c.coin), practiceMarket(c)]));
  const candleMap = new Map<string, Map<number, ReplayCandle>>();
  for (const series of tenMinCandles) {
    const byTime = new Map<number, ReplayCandle>();
    for (const bar of series.candles) byTime.set(bar.openMs, bar);
    candleMap.set(series.symbol, byTime);
  }
  const symbols = [...marketBySymbol.keys()].sort();
  const offsets = [0, 15_000, 40_000, 59_000] as const;
  const steps: ReplayStep[] = [];
  for (let minuteMs = startMs; minuteMs < endMs; minuteMs += MINUTE_MS) {
    for (const [phase, offset] of offsets.entries()) {
      const atMs = minuteMs + offset;
      const quotes: ReplayStepQuote[] = [];
      for (const symbol of symbols) {
        const m = marketBySymbol.get(symbol);
        if (!m) continue;
        const bar = candleMap.get(symbol)?.get(minuteMs);
        // A sparse recording cannot quote a market before its first candle.
        if (!bar) continue;
        const bullish = compare(bar.closePrice, bar.openPrice) >= 0;
        let rawPrice: Amount;
        if (phase === 0) rawPrice = bar.openPrice;
        else if (phase === 1) rawPrice = bullish ? bar.lowPrice : bar.highPrice;
        else if (phase === 2) rawPrice = bullish ? bar.highPrice : bar.lowPrice;
        else rawPrice = bar.closePrice;
        const { mark, bid, ask } = syntheticBookAt(rawPrice, m.tick);
        quotes.push({ coin: m.coin, symbol, mark, oracle: mark, bid, ask });
      }
      steps.push({ atMs, quotes, ...(phase === 0 ? {} : { withinCandle: true }) });
    }
  }
  return steps;
}

/** Rounds an exact 18-decimal Amount half-up to whole cents (0.01). */
export function roundToCent(amount: Amount): Amount {
  const cent = parseAmount('0.01');
  const half = cent / 2n;
  if (amount >= ZERO) return ((amount + half) / cent) * cent;
  return -(((-amount + half) / cent) * cent);
}

/**
 * Snaps an exact price Amount to both `tick` and Hyperliquid's 5-significant-figure rule
 * (whole dollars are always allowed; fractional prices have at most 5 significant digits).
 */
export function snapVenuePrice(amount: Amount, tick: Amount, mode: 'floor' | 'ceil' = 'floor'): Amount {
  const safeTick = tick > ZERO ? tick : parseAmount('0.000001');
  if (amount <= ZERO) return safeTick;
  const one = parseAmount('1');
  let step = safeTick;
  if (amount >= one * 10_000n) {
    step = one > safeTick ? one : safeTick;
  } else {
    let p = 1n;
    while (amount / p >= 100_000n) p *= 10n;
    if (p > step) step = p;
  }
  const rem = amount % step;
  if (rem === ZERO) return amount;
  const snapped = mode === 'ceil' ? amount + (step - rem) : amount - rem;
  return snapped > ZERO ? snapped : step;
}

/** Protective worst price for a market or trigger order: 5% beyond reference, snapped to venue price rules. */
export function protectivePrice(side: 'buy' | 'sell', reference: Amount, tick: Amount): Amount {
  const factor = side === 'buy' ? parseAmount('1.05') : parseAmount('0.95');
  const raw = mul(reference, factor, side === 'buy' ? 'ceil' : 'floor');
  return snapVenuePrice(raw, tick, side === 'buy' ? 'ceil' : 'floor');
}

/** Computes signed unrealized PnL from signed size, signed cost, and mark price. */
export function unrealisedOf(size: Amount, cost: Amount, mark: Amount): Amount {
  return sub(mul(size, mark), cost);
}

/** Safe exact entry price for display, snapped to market tick. */
export function exactEntry(size: Amount, cost: Amount, tick: Amount): Amount {
  if (size === ZERO) return ZERO;
  const absSize = size < ZERO ? -size : size;
  const absCost = cost < ZERO ? -cost : cost;
  return downToStep(div(absCost, absSize), tick);
}

export type PublicScenarioBuilder = (scenario: ReplayScenarioInternal) => ReplayScenarioPublic;
