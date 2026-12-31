import { abs, add, compare, formatAmount, max, min, mul, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { ACCOUNT_RATE_TERMS, type UserVenueFeeTerms } from '@intafaced/venue-contracts';
import type {
  ReplayCandle,
  ReplayDecision,
  ReplayMarketCandles,
  ReplayRunResult,
  ReplayScenarioPublic,
  VenueMarginMode,
} from '@intafaced/venue-contracts';
import { BPS_PER_X, feeTermsOf, practiceMarket, symbolOf, type ListedCoin, type PracticeMarket } from '../../market.js';
import { buildPublicScenario, runTwinFutures } from '../run.js';
import {
  buildStepsFromCandles,
  MINUTE_MS,
  syntheticBookAt,
  type ReplayInitialOrder,
  type ReplayInitialPosition,
  type ReplayScenarioInternal,
  type ReplayStep,
  type ReplayStepQuote,
} from '../types.js';
import { applyPerturbations, normalizeTape } from './schedule.js';
import { FlightScheduleError, type FlightHttpStartEvent, type FlightPerturbation, type FlightTape } from './types.js';

const DEFAULT_FALLBACK_SZ_DECIMALS = 4;
const DEFAULT_FALLBACK_MAX_LEVERAGE = 20;

export interface FlightScenarioOptions {
  readonly id?: string;
  readonly title?: string;
  readonly subtitle?: string;
  readonly primaryMarket?: string;
  readonly listedCoins?: readonly ListedCoin[];
  readonly perturbations?: readonly FlightPerturbation[];
}

export interface FlightCounterfactualRequest {
  readonly decisionB: ReplayDecision;
  readonly decisionA?: ReplayDecision;
  readonly scenarioOptions?: FlightScenarioOptions;
}

interface RawTickObservation {
  readonly atMs: number;
  readonly symbol: string;
  readonly mark: Amount | null;
  readonly oracle: Amount | null;
  readonly bid: Amount | null;
  readonly ask: Amount | null;
  readonly tradePrice: Amount | null;
}

interface RollingQuote {
  mark: Amount | null;
  oracle: Amount | null;
  bid: Amount | null;
  ask: Amount | null;
}

function isJsonObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Parses only exact decimal strings, bigint Amounts, or MaybeKnown<Amount> wrappers — never JS numbers. */
function tryParseAmount(value: unknown): Amount | null {
  if (typeof value === 'bigint') {
    try {
      return parseAmount(value);
    } catch {
      return null;
    }
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return null;
    try {
      return parseAmount(trimmed);
    } catch {
      return null;
    }
  }
  if (isJsonObject(value) && value.known === true) {
    return tryParseAmount(value.value);
  }
  return null;
}

function tryPositiveAmount(value: unknown): Amount | null {
  const parsed = tryParseAmount(value);
  return parsed !== null && parsed > ZERO ? parsed : null;
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function readSafeInt(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
}

function coinFromSymbol(symbol: string): string {
  const upper = symbol.trim().toUpperCase();
  if (upper.endsWith('-PERP')) return upper.slice(0, -5);
  const slash = upper.indexOf('/');
  if (slash > 0) return upper.slice(0, slash);
  const dash = upper.indexOf('-');
  if (dash > 0) return upper.slice(0, dash);
  return upper;
}

function perpSymbolOf(rawSymbol: string): string {
  return symbolOf(coinFromSymbol(rawSymbol));
}

function szDecimalsFromLot(lotSize: Amount): number {
  if (lotSize <= ZERO) return DEFAULT_FALLBACK_SZ_DECIMALS;
  const formatted = formatAmount(lotSize);
  const dot = formatted.indexOf('.');
  if (dot < 0) return 0;
  return Math.min(8, formatted.length - dot - 1);
}

function unwrapValue(body: unknown): unknown {
  if (isJsonObject(body) && 'value' in body) return body.value;
  return body;
}

function stripPathQuery(path: string): string {
  const q = path.indexOf('?');
  return q >= 0 ? path.slice(0, q) : path;
}

function queryParamFromStart(start: FlightHttpStartEvent, key: string): string | null {
  const fromObj = start.query?.[key];
  if (typeof fromObj === 'string' && fromObj.length > 0) return fromObj;
  const q = start.path.indexOf('?');
  if (q < 0) return null;
  const params = new URLSearchParams(start.path.slice(q + 1));
  const val = params.get(key);
  return val && val.length > 0 ? val : null;
}

function parseBookPrice(rawLevel: unknown): Amount | null {
  if (Array.isArray(rawLevel) && rawLevel.length >= 1) {
    return tryPositiveAmount(rawLevel[0]);
  }
  if (isJsonObject(rawLevel)) {
    return tryPositiveAmount(rawLevel.price) ?? tryPositiveAmount(rawLevel.px);
  }
  return null;
}

function bestFromLevels(rawLevels: unknown, side: 'bid' | 'ask'): Amount | null {
  if (!Array.isArray(rawLevels)) return null;
  let best: Amount | null = null;
  for (const level of rawLevels) {
    const px = parseBookPrice(level);
    if (px === null) continue;
    if (best === null) {
      best = px;
    } else if (side === 'bid' ? compare(px, best) > 0 : compare(px, best) < 0) {
      best = px;
    }
  }
  return best;
}

function feeTermsIn(told: unknown): UserVenueFeeTerms | null {
  if (!isJsonObject(told)) return null;
  const [feeTimes, rebateTimes] = [tryParseAmount(told.feeTimes), tryParseAmount(told.rebateTimes)];
  return feeTimes === null || rebateTimes === null ? null : { feeTimes, rebateTimes };
}

function parseListedMarket(row: unknown): { readonly listed: ListedCoin; readonly mark: Amount | null } | null {
  if (!isJsonObject(row)) return null;
  const rawSym = readString(row.symbol);
  if (!rawSym) return null;
  const kind = readString(row.kind);
  if (kind && kind !== 'perpetual') return null;
  if (!kind && !rawSym.toUpperCase().endsWith('-PERP')) return null;

  const coin = readString(row.baseAsset)?.toUpperCase() ?? coinFromSymbol(rawSym);
  const lotSize = tryPositiveAmount(row.lotSize);
  const szDecimalsRaw = readSafeInt(row.szDecimals);
  const szDecimals =
    szDecimalsRaw !== null && szDecimalsRaw >= 0
      ? szDecimalsRaw
      : lotSize !== null
        ? szDecimalsFromLot(lotSize)
        : DEFAULT_FALLBACK_SZ_DECIMALS;

  const maxLevBps = readSafeInt(row.maxLeverageBps);
  const maxLevDirect = readSafeInt(row.maxLeverage);
  const maxLeverage =
    maxLevBps !== null && maxLevBps >= BPS_PER_X
      ? Math.max(1, Math.floor(maxLevBps / BPS_PER_X))
      : maxLevDirect !== null && maxLevDirect >= 1
        ? maxLevDirect
        : DEFAULT_FALLBACK_MAX_LEVERAGE;

  const marginModes = Array.isArray(row.marginModes) ? row.marginModes : null;
  const onlyIsolated =
    typeof row.onlyIsolated === 'boolean'
      ? row.onlyIsolated
      : marginModes !== null && marginModes.length > 0 && !marginModes.includes('cross');

  const rawTiers = isJsonObject(row.marginTiers) && row.marginTiers.known === true ? row.marginTiers.value : row.marginTiers;
  const parsedTiers: { readonly from: string; readonly maxLeverage: number }[] = [];
  if (Array.isArray(rawTiers)) {
    for (const tier of rawTiers) {
      if (!isJsonObject(tier)) continue;
      const from = tryParseAmount(tier.fromNotional) ?? tryParseAmount(tier.from);
      const tierBps = readSafeInt(tier.maxLeverageBps);
      const tierLev = readSafeInt(tier.maxLeverage);
      const lev =
        tierBps !== null && tierBps >= BPS_PER_X
          ? Math.max(1, Math.floor(tierBps / BPS_PER_X))
          : tierLev !== null && tierLev >= 1
            ? tierLev
            : null;
      if (from !== null && from >= ZERO && lev !== null) {
        parsedTiers.push({ from: formatAmount(from), maxLeverage: lev });
      }
    }
  }
  const marginTiers = parsedTiers.length > 0 ? parsedTiers : [{ from: '0', maxLeverage }];
  const mark = tryPositiveAmount(row.mark) ?? tryPositiveAmount(row.markPrice);
  const terms = feeTermsIn(unwrapValue(row.feeTerms));

  return {
    listed: {
      coin,
      dex: null,
      szDecimals,
      maxLeverage,
      onlyIsolated,
      marginTiers,
      ...(terms === null ? {} : { feeTerms: terms }),
    },
    mark,
  };
}

function parseUsdcTotalFromBalances(body: unknown): Amount | null {
  const unwrapped = unwrapValue(body);
  if (!Array.isArray(unwrapped)) return null;
  let fallbackUsd: Amount | null = null;
  for (const row of unwrapped) {
    if (!isJsonObject(row)) continue;
    const asset = readString(row.asset)?.toUpperCase();
    const total = tryParseAmount(row.total) ?? tryParseAmount(row.free);
    if (!asset || total === null) continue;
    if (asset === 'USDC') return total;
    if (asset === 'USD' && fallbackUsd === null) fallbackUsd = total;
  }
  return fallbackUsd;
}

function parsePositionsFromBody(body: unknown): {
  readonly positions: readonly ReplayInitialPosition[];
  readonly marks: readonly { readonly symbol: string; readonly mark: Amount }[];
} {
  const unwrapped = unwrapValue(body);
  if (!Array.isArray(unwrapped)) return { positions: [], marks: [] };
  const positions: ReplayInitialPosition[] = [];
  const marks: { readonly symbol: string; readonly mark: Amount }[] = [];

  for (const row of unwrapped) {
    if (!isJsonObject(row)) continue;
    const rawSym = readString(row.symbol);
    const rawSize = tryParseAmount(row.size);
    const entryPrice = tryPositiveAmount(row.entryPrice);
    if (!rawSym || rawSize === null || rawSize === ZERO || entryPrice === null) continue;

    const symbol = perpSymbolOf(rawSym);
    const side = readString(row.side)?.toLowerCase();
    const absSize = abs(rawSize);
    const signedSize = side === 'short' ? -absSize : side === 'long' ? absSize : rawSize;
    const marginMode: VenueMarginMode = readString(row.marginMode) === 'isolated' ? 'isolated' : 'cross';
    const rawMargin = tryParseAmount(row.margin) ?? ZERO;
    const margin = marginMode === 'isolated' && rawMargin > ZERO ? rawMargin : ZERO;
    const levBps = readSafeInt(row.leverageBps);
    const levDirect = readSafeInt(row.leverage);
    const leverage =
      levBps !== null && levBps >= BPS_PER_X
        ? Math.max(1, Math.round(levBps / BPS_PER_X))
        : levDirect !== null && levDirect >= 1
          ? levDirect
          : 20;

    positions.push({
      symbol,
      size: signedSize,
      cost: mul(signedSize, entryPrice),
      margin,
      leverage,
      marginMode,
    });

    const mark = tryPositiveAmount(row.markPrice);
    if (mark !== null) marks.push({ symbol, mark });
  }
  return { positions, marks };
}

function parseOrdersFromBody(body: unknown): readonly ReplayInitialOrder[] {
  const unwrapped = unwrapValue(body);
  if (!Array.isArray(unwrapped)) return [];
  const out: ReplayInitialOrder[] = [];

  for (let idx = 0; idx < unwrapped.length; idx += 1) {
    const row = unwrapped[idx];
    if (!isJsonObject(row)) continue;
    const status = readString(row.status);
    if (status && status !== 'open' && status !== 'partially_filled' && status !== 'pending') continue;

    const rawSym = readString(row.symbol);
    const sideRaw = readString(row.side)?.toLowerCase();
    if (!rawSym || (sideRaw !== 'buy' && sideRaw !== 'sell')) continue;
    const symbol = perpSymbolOf(rawSym);

    const size = tryPositiveAmount(row.remaining) ?? tryPositiveAmount(row.amount) ?? tryPositiveAmount(row.size);
    if (size === null) continue;

    let kind: ReplayInitialOrder['kind'] = 'limit';
    let triggerPrice: Amount | null = null;
    if (isJsonObject(row.trigger)) {
      const trigPx = tryPositiveAmount(row.trigger.price);
      if (trigPx !== null) {
        triggerPrice = trigPx;
        kind = readString(row.trigger.role) === 'take_profit' ? 'target' : 'stop';
      }
    } else {
      const directTrig = tryPositiveAmount(row.triggerPrice);
      if (directTrig !== null) {
        triggerPrice = directTrig;
        kind = readString(row.kind) === 'target' ? 'target' : 'stop';
      }
    }

    const price = tryPositiveAmount(row.price) ?? triggerPrice;
    if (price === null) continue;

    const id = readString(row.venueClientOrderId) ?? readString(row.venueOrderId) ?? readString(row.id) ?? `flight-order-${idx + 1}`;
    out.push({
      id,
      symbol,
      side: sideRaw,
      kind,
      price,
      triggerPrice,
      size,
      reduceOnly: Boolean(row.reduceOnly),
    });
  }
  return out;
}

function parseCandlesFromBody(body: unknown): readonly ReplayCandle[] {
  const unwrapped = unwrapValue(body);
  const rows = Array.isArray(unwrapped) ? unwrapped : isJsonObject(unwrapped) && Array.isArray(unwrapped.candles) ? unwrapped.candles : [];

  const out: ReplayCandle[] = [];
  for (const row of rows) {
    if (Array.isArray(row) && row.length >= 6) {
      const openMs = readSafeInt(row[0]);
      const openPrice = tryPositiveAmount(row[1]);
      const highPrice = tryPositiveAmount(row[2]);
      const lowPrice = tryPositiveAmount(row[3]);
      const closePrice = tryPositiveAmount(row[4]);
      const baseVolume = tryParseAmount(row[5]) ?? ZERO;
      if (openMs !== null && openPrice !== null && highPrice !== null && lowPrice !== null && closePrice !== null) {
        out.push({ openMs, openPrice, highPrice, lowPrice, closePrice, baseVolume });
      }
      continue;
    }
    if (!isJsonObject(row)) continue;
    const openMs =
      readSafeInt(row.openMs) ??
      (typeof row.openAt === 'string' && Number.isFinite(Date.parse(row.openAt)) ? Date.parse(row.openAt) : null);
    const openPrice = tryPositiveAmount(row.openPrice) ?? tryPositiveAmount(row.open);
    const highPrice = tryPositiveAmount(row.highPrice) ?? tryPositiveAmount(row.high);
    const lowPrice = tryPositiveAmount(row.lowPrice) ?? tryPositiveAmount(row.low);
    const closePrice = tryPositiveAmount(row.closePrice) ?? tryPositiveAmount(row.close);
    const baseVolume = tryParseAmount(row.baseVolume) ?? tryParseAmount(row.volume) ?? ZERO;
    if (openMs !== null && openPrice !== null && highPrice !== null && lowPrice !== null && closePrice !== null) {
      out.push({ openMs, openPrice, highPrice, lowPrice, closePrice, baseVolume });
    }
  }
  return out.sort((a, b) => a.openMs - b.openMs);
}

function extractWsObservations(data: unknown, atMs: number): readonly RawTickObservation[] {
  if (!isJsonObject(data)) return [];
  const out: RawTickObservation[] = [];

  // 1. MarkHub snapshot / update: { type: 'snapshot' | 'update', marks: { 'BTC-PERP': '49199' } }
  if (isJsonObject(data.marks)) {
    for (const [rawSym, rawPx] of Object.entries(data.marks)) {
      const mark = tryPositiveAmount(rawPx);
      if (mark !== null) {
        out.push({ atMs, symbol: perpSymbolOf(rawSym), mark, oracle: mark, bid: null, ask: null, tradePrice: null });
      }
    }
    return out;
  }

  const type = readString(data.type);
  const rawSym = readString(data.symbol) ?? readString(data.marketId) ?? readString(data.coin);

  // 2. Single futures mark frame: { type: 'mark', symbol: 'BTC-PERP', price: '49199' }
  if (type === 'mark' && rawSym) {
    const mark = tryPositiveAmount(data.price) ?? tryPositiveAmount(data.markPrice) ?? tryPositiveAmount(data.mark);
    if (mark !== null) {
      const oracle = tryPositiveAmount(data.oracle) ?? tryPositiveAmount(data.indexPrice) ?? mark;
      out.push({ atMs, symbol: perpSymbolOf(rawSym), mark, oracle, bid: null, ask: null, tradePrice: null });
    }
    return out;
  }

  // 3. Depth snapshot / delta: { type: 'snapshot' | 'delta', marketId, bids, asks }
  if ((type === 'snapshot' || type === 'delta' || type === 'book') && rawSym && (Array.isArray(data.bids) || Array.isArray(data.asks))) {
    const bid = bestFromLevels(data.bids, 'bid');
    const ask = bestFromLevels(data.asks, 'ask');
    if (bid !== null || ask !== null) {
      out.push({ atMs, symbol: perpSymbolOf(rawSym), mark: null, oracle: null, bid, ask, tradePrice: null });
    }
    return out;
  }

  // 4. Trade print(s): { type: 'trade', marketId | symbol, price } or { type: 'trades', trades: [...] }
  if (type === 'trade' && rawSym) {
    const tradePrice = tryPositiveAmount(data.price) ?? tryPositiveAmount(data.px);
    if (tradePrice !== null) {
      out.push({ atMs, symbol: perpSymbolOf(rawSym), mark: null, oracle: null, bid: null, ask: null, tradePrice });
    }
    return out;
  }
  if (Array.isArray(data.trades)) {
    for (const row of data.trades) {
      if (!isJsonObject(row)) continue;
      const sym = readString(row.symbol) ?? readString(row.marketId) ?? rawSym;
      const tradePrice = tryPositiveAmount(row.price) ?? tryPositiveAmount(row.px);
      if (sym && tradePrice !== null) {
        out.push({ atMs, symbol: perpSymbolOf(sym), mark: null, oracle: null, bid: null, ask: null, tradePrice });
      }
    }
    return out;
  }

  // 5. Ticker rows or single ticker frame
  const tickerRows = Array.isArray(data.rows) ? data.rows : Array.isArray(data.tickers) ? data.tickers : null;
  if (tickerRows) {
    for (const row of tickerRows) {
      if (!isJsonObject(row)) continue;
      const sym = readString(row.symbol) ?? readString(row.marketId);
      if (!sym) continue;
      const mark = tryPositiveAmount(row.markPrice) ?? tryPositiveAmount(row.mark);
      const bid = tryPositiveAmount(row.bid) ?? tryPositiveAmount(row.bestBid);
      const ask = tryPositiveAmount(row.ask) ?? tryPositiveAmount(row.bestAsk);
      const tradePrice = tryPositiveAmount(row.lastPrice) ?? tryPositiveAmount(row.price);
      if (mark !== null || bid !== null || ask !== null || tradePrice !== null) {
        out.push({ atMs, symbol: perpSymbolOf(sym), mark, oracle: mark, bid, ask, tradePrice });
      }
    }
    return out;
  }

  if (rawSym) {
    const mark = tryPositiveAmount(data.markPrice) ?? tryPositiveAmount(data.mark);
    const bid = tryPositiveAmount(data.bid) ?? tryPositiveAmount(data.bestBid);
    const ask = tryPositiveAmount(data.ask) ?? tryPositiveAmount(data.bestAsk);
    const tradePrice = tryPositiveAmount(data.lastPrice);
    if (mark !== null || bid !== null || ask !== null || tradePrice !== null) {
      out.push({ atMs, symbol: perpSymbolOf(rawSym), mark, oracle: mark, bid, ask, tradePrice });
    }
  }

  return out;
}

function synthesizeCandlesFromSteps(steps: readonly ReplayStep[]): readonly ReplayMarketCandles[] {
  const bySymbol = new Map<string, Map<number, ReplayCandle>>();
  for (const step of steps) {
    const minuteMs = Math.floor(step.atMs / MINUTE_MS) * MINUTE_MS;
    for (const quote of step.quotes) {
      let byMin = bySymbol.get(quote.symbol);
      if (!byMin) {
        byMin = new Map();
        bySymbol.set(quote.symbol, byMin);
      }
      const existing = byMin.get(minuteMs);
      if (!existing) {
        byMin.set(minuteMs, {
          openMs: minuteMs,
          openPrice: quote.mark,
          highPrice: quote.mark,
          lowPrice: quote.mark,
          closePrice: quote.mark,
          baseVolume: ZERO,
        });
      } else {
        byMin.set(minuteMs, {
          openMs: minuteMs,
          openPrice: existing.openPrice,
          highPrice: max(existing.highPrice, quote.mark),
          lowPrice: min(existing.lowPrice, quote.mark),
          closePrice: quote.mark,
          baseVolume: existing.baseVolume,
        });
      }
    }
  }
  return [...bySymbol.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([symbol, byMin]) => ({
      symbol,
      candles: [...byMin.values()].sort((a, b) => a.openMs - b.openMs),
    }));
}

function resolveQuote(
  state: RollingQuote,
  market: PracticeMarket,
): { readonly quote: ReplayStepQuote; readonly syntheticBook: boolean } | null {
  let mark = state.mark;
  if (mark === null) {
    if (state.bid !== null && state.ask !== null) {
      mark = (state.bid + state.ask) / 2n;
    } else if (state.bid !== null) {
      mark = state.bid;
    } else if (state.ask !== null) {
      mark = state.ask;
    }
  }
  if (mark === null || mark <= ZERO) return null;

  const oracle = state.oracle ?? mark;
  const hasValidBook =
    state.bid !== null && state.ask !== null && state.bid > ZERO && state.ask > ZERO && compare(state.bid, state.ask) <= 0;
  if (hasValidBook && state.bid !== null && state.ask !== null) {
    return {
      quote: { coin: market.coin, symbol: market.symbol, mark, oracle, bid: state.bid, ask: state.ask },
      syntheticBook: false,
    };
  }
  const synth = syntheticBookAt(mark, market.tick);
  return {
    quote: { coin: market.coin, symbol: market.symbol, mark: synth.mark, oracle, bid: synth.bid, ask: synth.ask },
    syntheticBook: true,
  };
}

function buildStepsFromTicks(args: {
  readonly observations: readonly RawTickObservation[];
  readonly marketsBySymbol: ReadonlyMap<string, PracticeMarket>;
}): { readonly steps: readonly ReplayStep[]; readonly usedSyntheticBook: boolean; readonly backfilledInitial: boolean } {
  const { observations, marketsBySymbol } = args;
  if (observations.length === 0) {
    return { steps: [], usedSyntheticBook: false, backfilledInitial: false };
  }

  // Group observations by timestamp while preserving chronological arrival order.
  const sorted = [...observations].sort((a, b) => a.atMs - b.atMs);
  const earliestKnown = new Map<string, RollingQuote>();
  for (const obs of sorted) {
    const cur = earliestKnown.get(obs.symbol) ?? { mark: null, oracle: null, bid: null, ask: null };
    if (cur.mark === null) cur.mark = obs.mark ?? obs.tradePrice;
    if (cur.oracle === null) cur.oracle = obs.oracle ?? cur.mark;
    if (cur.bid === null && obs.bid !== null) cur.bid = obs.bid;
    if (cur.ask === null && obs.ask !== null) cur.ask = obs.ask;
    earliestKnown.set(obs.symbol, cur);
  }

  const rolling = new Map<string, RollingQuote>();
  const symbols = [...marketsBySymbol.keys()].sort();
  let usedSyntheticBook = false;
  let backfilledInitial = false;

  const grouped: { readonly atMs: number; readonly items: RawTickObservation[] }[] = [];
  for (const obs of sorted) {
    const prev = grouped.at(-1);
    if (prev && prev.atMs === obs.atMs) prev.items.push(obs);
    else grouped.push({ atMs: obs.atMs, items: [obs] });
  }

  const steps: ReplayStep[] = [];
  for (let g = 0; g < grouped.length; g += 1) {
    const group = grouped[g];
    if (!group) continue;
    for (const obs of group.items) {
      const cur = rolling.get(obs.symbol) ?? { mark: null, oracle: null, bid: null, ask: null };
      if (obs.mark !== null) {
        cur.mark = obs.mark;
        cur.oracle = obs.oracle ?? obs.mark;
      } else if (obs.tradePrice !== null && cur.mark === null) {
        cur.mark = obs.tradePrice;
        cur.oracle = obs.tradePrice;
      } else if (obs.tradePrice !== null) {
        cur.mark = obs.tradePrice;
      }
      if (obs.bid !== null) cur.bid = obs.bid;
      if (obs.ask !== null) cur.ask = obs.ask;
      rolling.set(obs.symbol, cur);
    }

    if (g === 0) {
      for (const symbol of symbols) {
        if (!rolling.has(symbol)) {
          const seed = earliestKnown.get(symbol);
          if (seed) {
            rolling.set(symbol, { ...seed });
            backfilledInitial = true;
          }
        }
      }
    }

    const quotes: ReplayStepQuote[] = [];
    for (const symbol of symbols) {
      const market = marketsBySymbol.get(symbol);
      const state = rolling.get(symbol);
      if (!market || !state) continue;
      const resolved = resolveQuote(state, market);
      if (!resolved) continue;
      if (resolved.syntheticBook) usedSyntheticBook = true;
      quotes.push(resolved.quote);
    }

    if (quotes.length > 0) {
      steps.push({ atMs: group.atMs, quotes });
    }
  }

  return { steps, usedSyntheticBook, backfilledInitial };
}

/**
 * Converts a recorded `FlightTape` into a deterministic `ReplayScenarioInternal` ready for
 * `buildPublicScenario` and `runTwinFutures`.
 * Uses exact recorded WS / HTTP price and book ticks, falling back cleanly to recorded 1m candles
 * only when no live ticks exist, and discloses every missing feed honestly in `gaps`.
 */
export function flightTapeToScenario(tape: FlightTape, options: FlightScenarioOptions = {}): ReplayScenarioInternal {
  const prepared = options.perturbations?.length ? applyPerturbations(tape, options.perturbations) : normalizeTape(tape);
  const gaps: string[] = [];

  if (prepared.warmStart) {
    gaps.push('Tape was sliced into a warm-start window; state before the cutoff comes from the latest pre-cutoff snapshot per endpoint.');
  }
  if (prepared.truncated) {
    gaps.push('Flight recorder buffer was truncated before capture completed.');
  }

  const startsByRid = new Map<string, FlightHttpStartEvent>();
  const listedByCoin = new Map<string, ListedCoin>();
  if (options.listedCoins) {
    for (const coin of options.listedCoins) listedByCoin.set(coin.coin.toUpperCase(), coin);
  }

  const extracted: {
    sawMarketsEndpoint: boolean;
    initialBalanceTotal: Amount | null;
    initialPositions: readonly ReplayInitialPosition[];
    sawPositionsEndpoint: boolean;
    initialOrders: readonly ReplayInitialOrder[];
    sawOrdersEndpoint: boolean;
  } = {
    sawMarketsEndpoint: Boolean(options.listedCoins && options.listedCoins.length > 0),
    initialBalanceTotal: null,
    initialPositions: [],
    sawPositionsEndpoint: false,
    initialOrders: [],
    sawOrdersEndpoint: false,
  };

  const observations: RawTickObservation[] = [];
  const positionSeedMarks: RawTickObservation[] = [];
  const candlesBySymbol = new Map<string, ReplayCandle[]>();

  const processHttpResponse = (start: FlightHttpStartEvent, body: unknown, absMs: number): void => {
    const path = stripPathQuery(start.path);

    if (path === '/api/v1/venue/markets' || path === '/api/v1/venue/market-states') {
      const unwrapped = unwrapValue(body);
      const rows = Array.isArray(unwrapped)
        ? unwrapped
        : isJsonObject(unwrapped) && Array.isArray(unwrapped.markets)
          ? unwrapped.markets
          : [];
      for (const row of rows) {
        const parsed = parseListedMarket(row);
        if (!parsed) continue;
        extracted.sawMarketsEndpoint = true;
        if (!listedByCoin.has(parsed.listed.coin)) {
          listedByCoin.set(parsed.listed.coin, parsed.listed);
        }
        if (parsed.mark !== null) {
          observations.push({
            atMs: absMs,
            symbol: symbolOf(parsed.listed.coin),
            mark: parsed.mark,
            oracle: parsed.mark,
            bid: null,
            ask: null,
            tradePrice: null,
          });
        }
      }
      return;
    }

    if (path === '/api/v1/venue/balances' && extracted.initialBalanceTotal === null) {
      const total = parseUsdcTotalFromBalances(body);
      if (total !== null) extracted.initialBalanceTotal = total;
      return;
    }

    if (path === '/api/v1/venue/positions' && !extracted.sawPositionsEndpoint) {
      const parsed = parsePositionsFromBody(body);
      extracted.sawPositionsEndpoint = true;
      extracted.initialPositions = parsed.positions;
      for (const m of parsed.marks) {
        positionSeedMarks.push({ atMs: absMs, symbol: m.symbol, mark: m.mark, oracle: m.mark, bid: null, ask: null, tradePrice: null });
      }
      return;
    }

    if (path === '/api/v1/venue/orders/open' && !extracted.sawOrdersEndpoint) {
      extracted.sawOrdersEndpoint = true;
      extracted.initialOrders = parseOrdersFromBody(body);
      return;
    }

    if (path === '/api/v1/venue/public-book') {
      const unwrapped = unwrapValue(body);
      if (!isJsonObject(unwrapped)) return;
      const sym = readString(unwrapped.symbol) ?? queryParamFromStart(start, 'symbol');
      if (!sym) return;
      const bid = bestFromLevels(unwrapped.bids, 'bid');
      const ask = bestFromLevels(unwrapped.asks, 'ask');
      if (bid !== null || ask !== null) {
        observations.push({ atMs: absMs, symbol: perpSymbolOf(sym), mark: null, oracle: null, bid, ask, tradePrice: null });
      }
      return;
    }

    if (path === '/api/v1/venue/candles') {
      const sym = queryParamFromStart(start, 'symbol');
      if (!sym) return;
      const parsed = parseCandlesFromBody(body);
      if (parsed.length > 0) {
        const perpSym = perpSymbolOf(sym);
        const existing = candlesBySymbol.get(perpSym) ?? [];
        const byTime = new Map<number, ReplayCandle>();
        for (const c of existing) byTime.set(c.openMs, c);
        for (const c of parsed) byTime.set(c.openMs, c);
        candlesBySymbol.set(
          perpSym,
          [...byTime.values()].sort((a, b) => a.openMs - b.openMs),
        );
      }
    }
  };

  for (const event of prepared.events) {
    const absMs = prepared.startedAtMs + event.tMs;
    if (event.kind === 'http.start') {
      startsByRid.set(event.rid, event);
      continue;
    }
    if (event.kind === 'http.body') {
      if (!event.ok || event.body === undefined || event.body === null) continue;
      const start = startsByRid.get(event.rid);
      if (!start) continue;
      const path = stripPathQuery(start.path);
      if (path === '/api/v1/together' && isJsonObject(event.body)) {
        const parts = Array.isArray(event.body.parts) ? event.body.parts : Array.isArray(event.body.answers) ? event.body.answers : null;
        if (parts) {
          for (const part of parts) {
            if (!isJsonObject(part) || part.ok === false) continue;
            const partPath = readString(part.part) ?? readString(part.path);
            if (!partPath) continue;
            const partBody = 'data' in part ? part.data : part.body;
            if (partBody === undefined || partBody === null) continue;
            processHttpResponse(
              { kind: start.kind, seq: start.seq, tMs: start.tMs, rid: start.rid, method: start.method, path: partPath },
              partBody,
              absMs,
            );
          }
          continue;
        }
      }
      processHttpResponse(start, event.body, absMs);
      continue;
    }
    if (event.kind === 'ws.in') {
      observations.push(...extractWsObservations(event.data, absMs));
    }
  }

  // Include position mark prices if no dedicated mark/book/trade observation existed for a held symbol.
  const observedSymbols = new Set(observations.map((o) => o.symbol));
  for (const seed of positionSeedMarks) {
    if (!observedSymbols.has(seed.symbol)) {
      observations.push(seed);
      observedSymbols.add(seed.symbol);
    }
  }

  // Ensure every referenced symbol has a ListedCoin entry (falling back honestly when /markets was absent).
  const referencedSymbols = new Set<string>([
    ...observedSymbols,
    ...candlesBySymbol.keys(),
    ...extracted.initialPositions.map((p) => p.symbol),
    ...extracted.initialOrders.map((o) => o.symbol),
  ]);

  let inferredMarkets = false;
  for (const sym of referencedSymbols) {
    const coin = coinFromSymbol(sym);
    if (!listedByCoin.has(coin)) {
      inferredMarkets = true;
      listedByCoin.set(coin, {
        coin,
        dex: null,
        szDecimals: DEFAULT_FALLBACK_SZ_DECIMALS,
        maxLeverage: DEFAULT_FALLBACK_MAX_LEVERAGE,
        onlyIsolated: false,
        marginTiers: [{ from: '0', maxLeverage: DEFAULT_FALLBACK_MAX_LEVERAGE }],
      });
    }
  }

  const untold = [...listedByCoin.values()].filter((c) => !feeTermsOf(c).known);
  for (const c of untold) listedByCoin.set(c.coin.toUpperCase(), { ...c, feeTerms: ACCOUNT_RATE_TERMS });
  if (untold.length > 0)
    gaps.push(
      `What these markets charge was absent in the tape, so the account’s own rate was used: ${untold.map((c) => c.coin).join(', ')}.`,
    );

  const listedCoins = [...listedByCoin.values()].sort((a, b) => a.coin.localeCompare(b.coin));
  const marketsBySymbol = new Map<string, PracticeMarket>(listedCoins.map((c) => [symbolOf(c.coin), practiceMarket(c)]));

  if (!extracted.sawMarketsEndpoint || inferredMarkets) {
    gaps.push(
      'Market specifications (/api/v1/venue/markets) were absent or incomplete in the tape; fallback lot and leverage rules were used for unlisted symbols.',
    );
  }
  if (extracted.initialBalanceTotal === null) {
    gaps.push('Account balances (/api/v1/venue/balances) were not recorded in the tape; starting cross cash defaulted to 0 USDC.');
  }
  if (!extracted.sawPositionsEndpoint) {
    gaps.push('Open positions (/api/v1/venue/positions) were not recorded in the tape.');
  }
  if (!extracted.sawOrdersEndpoint) {
    gaps.push('Open orders (/api/v1/venue/orders/open) were not recorded in the tape.');
  }

  let steps: readonly ReplayStep[];
  let startMs: number;
  let endMs: number;
  let leadCandles: readonly ReplayMarketCandles[];
  let revealedCandles: readonly ReplayMarketCandles[];

  const tickResult = buildStepsFromTicks({ observations, marketsBySymbol });
  if (tickResult.steps.length > 0) {
    steps = tickResult.steps;
    startMs = steps[0]?.atMs ?? prepared.startedAtMs;
    endMs = Math.max(steps[steps.length - 1]?.atMs ?? startMs, startMs + 1);
    if (tickResult.usedSyntheticBook) {
      gaps.push('Full order book depth was not recorded on every tick; 1-tick synthetic bid/ask spreads around recorded marks were used.');
    }
    if (tickResult.backfilledInitial) {
      gaps.push('Some markets had no tick at the opening timestamp; their earliest recorded price in the tape seeded T0.');
    }
    if (candlesBySymbol.size > 0) {
      const sortedCandleSyms = [...candlesBySymbol.keys()].sort();
      leadCandles = sortedCandleSyms.map((symbol) => ({
        symbol,
        candles: (candlesBySymbol.get(symbol) ?? []).filter((c) => c.openMs < startMs),
      }));
      const post = sortedCandleSyms.map((symbol) => ({
        symbol,
        candles: (candlesBySymbol.get(symbol) ?? []).filter((c) => c.openMs >= startMs),
      }));
      revealedCandles = post.some((s) => s.candles.length > 0) ? post : synthesizeCandlesFromSteps(steps);
    } else {
      leadCandles = [];
      revealedCandles = synthesizeCandlesFromSteps(steps);
      gaps.push('Pre-window leading 1-minute candles were not recorded in the tape.');
    }
  } else if (candlesBySymbol.size > 0) {
    const allCandles = [...candlesBySymbol.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([symbol, candles]) => ({ symbol, candles }));
    let minOpenMs = Number.POSITIVE_INFINITY;
    let maxOpenMs = 0;
    for (const series of allCandles) {
      for (const bar of series.candles) {
        if (bar.openMs < minOpenMs) minOpenMs = bar.openMs;
        if (bar.openMs > maxOpenMs) maxOpenMs = bar.openMs;
      }
    }
    startMs = Number.isFinite(minOpenMs) ? minOpenMs : prepared.startedAtMs;
    endMs = maxOpenMs + MINUTE_MS;
    leadCandles = [];
    revealedCandles = allCandles;
    steps = buildStepsFromCandles({ coins: listedCoins, tenMinCandles: allCandles, startMs, endMs });
    gaps.push('No tick-by-tick WebSocket prices or order book frames were recorded; replay stepped through recorded 1-minute candles.');
  } else {
    throw new FlightScheduleError(
      'invalid_tape',
      `flight tape ${prepared.sessionId} contains no recorded prices, order books, or 1-minute candles to replay`,
    );
  }

  // Filter initial positions and orders to markets present in steps[0] so PracticeEngine always has live marks for held markets.
  const liveAtT0 = new Set((steps[0]?.quotes ?? []).map((q) => q.symbol));
  const clampedPositions: ReplayInitialPosition[] = [];
  for (const pos of extracted.initialPositions) {
    const market = marketsBySymbol.get(pos.symbol);
    if (!market || !liveAtT0.has(pos.symbol)) {
      gaps.push(`Skipped recorded position in ${pos.symbol} because no market price was recorded for it.`);
      continue;
    }
    const leverage = Math.min(Math.max(1, pos.leverage), market.maxLeverage);
    const marginMode: VenueMarginMode = market.onlyIsolated ? 'isolated' : pos.marginMode;
    clampedPositions.push({ ...pos, leverage, marginMode });
  }
  const filteredOrders = extracted.initialOrders.filter((o) => liveAtT0.has(o.symbol));

  // PracticeVenue balances.total equals (cash + sum(isolated position margins)). Subtract isolated margins so seed matches exact equity.
  const isolatedMarginSum = clampedPositions.reduce((sum, p) => (p.marginMode === 'isolated' ? add(sum, p.margin) : sum), ZERO);
  const rawCash = extracted.initialBalanceTotal !== null ? sub(extracted.initialBalanceTotal, isolatedMarginSum) : ZERO;
  const initialCash = rawCash > ZERO ? rawCash : ZERO;

  gaps.push('Hourly funding rates were not recorded in the tape; funding payments are omitted.');

  const primaryMarket =
    options.primaryMarket ??
    clampedPositions[0]?.symbol ??
    steps[0]?.quotes[0]?.symbol ??
    (listedCoins[0] ? symbolOf(listedCoins[0].coin) : 'BTC-PERP');

  return {
    id: options.id ?? `flight:${prepared.sessionId}`,
    title: options.title ?? `Captured session · ${primaryMarket}`,
    subtitle: options.subtitle ?? `Flight tape ${prepared.sessionId} (${prepared.servedCommit.slice(0, 8)})`,
    source: 'recorded',
    address: null,
    startMs,
    endMs,
    primaryMarket,
    listedCoins,
    leadCandles,
    revealedCandles,
    steps,
    fundingRates: [],
    initialCash,
    initialPositions: clampedPositions,
    initialOrders: filteredOrders,
    volume14d: ZERO,
    actualEvents: [],
    gaps,
  };
}

/** Builds the pre-run public snapshot (T0 + leading candles) for a captured flight tape. */
export function buildFlightPublicScenario(tape: FlightTape, options?: FlightScenarioOptions): ReplayScenarioPublic {
  return buildPublicScenario(flightTapeToScenario(tape, options));
}

/**
 * Runs a captured beta trading moment through the exact-cent twin-future replay engine
 * ("with one thing changed") and returns both futures plus the exact cent-reconciled receipt.
 */
export async function replayFlightCounterfactual(tape: FlightTape, request: FlightCounterfactualRequest): Promise<ReplayRunResult> {
  const scenario = flightTapeToScenario(tape, request.scenarioOptions);
  return runTwinFutures(scenario, request.decisionB, request.decisionA ?? null);
}
