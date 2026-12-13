import { div, formatAmount, mul, parseAmount } from '@intafaced/ledger-client/money';
import { z } from 'zod';
import {
  QUANT_ACCOUNT_RULE_UNSET,
  QUANT_BACKTEST_HISTORY_RANGE,
  QUANT_BACKTEST_LAKE_MISSING,
  QUANT_COST_UNSET,
  QuantError,
} from '../errors.js';
import { barSpanMs, type Bar, type BarSize } from './bars.js';

export interface HistoryPort {
  readonly wired: boolean;
  bars(query: { readonly symbol: string; readonly barSize: BarSize; readonly fromMs: number; readonly toMs: number }): Promise<Bar[]>;
}

export interface FeePort {
  readonly wired: boolean;
  fee(symbol: string): Promise<{ readonly version: string; readonly makerBps: number; readonly takerBps: number }>;
}

const HISTORY_BARS_BACK = 720;

const price = z.string().regex(/^\d+(\.\d{1,18})?$/);
const candleRow = z.tuple([z.number().int(), price, price, price, price, z.string()]);
const publishedFees = z.object({
  version: z.string().min(1),
  fees: z.record(z.string(), z.object({ makerBps: z.number().int().nonnegative(), takerBps: z.number().int().nonnegative() })),
});

type Fetch = (url: string, init?: { signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

async function getJson(fetchImpl: Fetch, url: string, timeoutMs: number): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    return { status: res.status, body: await res.json().catch(() => null) };
  } finally {
    clearTimeout(timer);
  }
}

function codeOf(body: unknown): string {
  return body && typeof body === 'object' && typeof (body as { intafacedCode?: unknown }).intafacedCode === 'string'
    ? (body as { intafacedCode: string }).intafacedCode
    : 'no code';
}

export function missingHistory(): HistoryPort {
  return {
    wired: false,
    bars: async () => {
      throw new QuantError(QUANT_BACKTEST_LAKE_MISSING, 'the history read is not wired (TRADE_URL is unset); no bar is invented');
    },
  };
}

export function missingFees(): FeePort {
  return {
    wired: false,
    fee: async () => {
      throw new QuantError(QUANT_COST_UNSET, 'fees — the published fee schedule read is not wired (TRADE_URL is unset)');
    },
  };
}

export function tradeHistoryPort(options: {
  readonly tradeUrl: string;
  readonly now: () => number;
  readonly fetch?: Fetch;
  readonly timeoutMs?: number;
}): HistoryPort {
  const base = options.tradeUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as Fetch);
  return {
    wired: true,
    async bars({ symbol, barSize, fromMs, toMs }) {
      const span = barSpanMs(barSize);
      const now = options.now();
      if (fromMs < now - (HISTORY_BARS_BACK - 1) * span) {
        throw new QuantError(
          QUANT_BACKTEST_HISTORY_RANGE,
          `the window starts more than ${HISTORY_BARS_BACK} bars of ${barSize} before now; the history read reaches back that far`,
        );
      }
      const url = `${base}/api/v1/ohlcv/${encodeURIComponent(symbol)}?timeframe=${barSize}&since=${fromMs}&limit=${HISTORY_BARS_BACK}`;
      let answer: { status: number; body: unknown };
      try {
        answer = await getJson(fetchImpl, url, options.timeoutMs ?? 10_000);
      } catch (cause) {
        throw new QuantError(QUANT_BACKTEST_LAKE_MISSING, 'the history read did not answer; no bar is invented', { cause });
      }
      if (answer.status !== 200) {
        throw new QuantError(
          QUANT_BACKTEST_LAKE_MISSING,
          `the history read answered ${answer.status} (${codeOf(answer.body)}); no bar is invented`,
        );
      }
      const rows = z.array(candleRow).safeParse(answer.body);
      if (!rows.success) throw new QuantError(QUANT_BACKTEST_LAKE_MISSING, 'the history read answered rows that are not candles');
      const end = Math.min(toMs, now);
      const byOpen = new Map<number, Bar>();
      for (const [openTimeMs, open, high, low, close] of rows.data) {
        if (openTimeMs < fromMs || openTimeMs + span > end || openTimeMs % span !== 0) continue;
        if (byOpen.has(openTimeMs)) {
          throw new QuantError(QUANT_BACKTEST_LAKE_MISSING, 'the history read answered two candles for one interval');
        }
        byOpen.set(openTimeMs, {
          openTimeMs,
          open: parseAmount(open),
          high: parseAmount(high),
          low: parseAmount(low),
          close: parseAmount(close),
        });
      }
      return [...byOpen.values()].sort((a, b) => a.openTimeMs - b.openTimeMs);
    },
  };
}

export type VenuePrices = { readonly venueMarket: string; readonly test: boolean; readonly bars: Bar[] } | { readonly unavailable: string };

export interface VenuePricePort {
  readonly wired: boolean;
  bars(query: { readonly symbol: string; readonly barSize: BarSize; readonly fromMs: number; readonly toMs: number }): Promise<VenuePrices>;
}

const VENUE_BARS_BACK = 500;

const venueCandles = z.object({
  symbol: z.string().min(1),
  test: z.boolean(),
  value: z.array(z.object({ openAt: z.string(), openPrice: price, highPrice: price, lowPrice: price, closePrice: price })),
});

export function missingVenuePrices(): VenuePricePort {
  return {
    wired: false,
    bars: async () => ({ unavailable: "the venue's price read is not wired (TRADE_URL is unset)" }),
  };
}

export function tradeVenuePricePort(options: {
  readonly tradeUrl: string;
  readonly now: () => number;
  readonly fetch?: Fetch;
  readonly timeoutMs?: number;
}): VenuePricePort {
  const base = options.tradeUrl.replace(/\/+$/, '');
  const fetchImpl: Fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  return {
    wired: true,
    async bars({ symbol, barSize, fromMs, toMs }) {
      const span = barSpanMs(barSize);
      const now = options.now();
      if (fromMs < now - (VENUE_BARS_BACK - 1) * span) {
        throw new QuantError(
          QUANT_BACKTEST_HISTORY_RANGE,
          `the run started more than ${VENUE_BARS_BACK} bars of ${barSize} ago; the venue's price read reaches back that far`,
        );
      }
      const asset = baseAssetOf(symbol);
      const url = `${base}/api/v1/venue/spot-candles?base=${encodeURIComponent(asset)}&interval=${barSize}&limit=${VENUE_BARS_BACK}`;
      let answer: { status: number; body: unknown };
      try {
        answer = await getJson(fetchImpl, url, options.timeoutMs ?? 10_000);
      } catch {
        return { unavailable: "the venue's price read did not answer" };
      }
      if (answer.status !== 200) return { unavailable: `the venue's price read answered ${answer.status} (${codeOf(answer.body)})` };
      const read = venueCandles.safeParse(answer.body);
      if (!read.success) return { unavailable: "the venue's price read answered rows that are not candles" };
      const end = Math.min(toMs, now);
      const byOpen = new Map<number, Bar>();
      for (const candle of read.data.value) {
        const openTimeMs = Date.parse(candle.openAt);
        if (!Number.isFinite(openTimeMs) || openTimeMs < fromMs || openTimeMs + span > end || openTimeMs % span !== 0) continue;
        if (byOpen.has(openTimeMs)) return { unavailable: "the venue's price read answered two candles for one interval" };
        byOpen.set(openTimeMs, {
          openTimeMs,
          open: parseAmount(candle.openPrice),
          high: parseAmount(candle.highPrice),
          low: parseAmount(candle.lowPrice),
          close: parseAmount(candle.closePrice),
        });
      }
      return {
        venueMarket: read.data.symbol,
        test: read.data.test,
        bars: [...byOpen.values()].sort((a, b) => a.openTimeMs - b.openTimeMs),
      };
    },
  };
}

export function tradeFeePort(options: { readonly tradeUrl: string; readonly fetch?: Fetch; readonly timeoutMs?: number }): FeePort {
  const base = options.tradeUrl.replace(/\/+$/, '');
  const fetchImpl = options.fetch ?? (globalThis.fetch as unknown as Fetch);
  return {
    wired: true,
    async fee(symbol) {
      let answer: { status: number; body: unknown };
      try {
        answer = await getJson(fetchImpl, `${base}/api/v1/fees/published`, options.timeoutMs ?? 10_000);
      } catch (cause) {
        throw new QuantError(QUANT_COST_UNSET, 'fees — the published fee schedule read did not answer', { cause });
      }
      if (answer.status !== 200) {
        throw new QuantError(QUANT_COST_UNSET, `fees — the published fee schedule read answered ${answer.status} (${codeOf(answer.body)})`);
      }
      const parsed = publishedFees.safeParse(answer.body);
      if (!parsed.success) throw new QuantError(QUANT_COST_UNSET, 'fees — the published fee schedule read is not a schedule');
      const row = parsed.data.fees[symbol];
      if (!row) throw new QuantError(QUANT_COST_UNSET, `fees — the published schedule has no rate for ${symbol}`);
      return { version: parsed.data.version, makerBps: row.makerBps, takerBps: row.takerBps };
    },
  };
}

export interface VenueMarginRules {
  readonly venueMarket: string | null;
  readonly maxLeverage: string | null;
  readonly maintenancePercent: string | null;
  readonly test: boolean;
}

export interface MarginRulesPort {
  readonly wired: boolean;
  rules(symbol: string): Promise<VenueMarginRules>;
}

const marginRulesAnswer = z.object({
  symbol: z.string().min(1),
  maxLeverageBps: z.number().int().positive().nullable(),
  maintenanceRate: price.nullable(),
  test: z.boolean(),
});

function baseAssetOf(symbol: string): string {
  const [asset = ''] = symbol.split(/[/-]/);
  return asset.toUpperCase();
}

export function missingMarginRules(): MarginRulesPort {
  return {
    wired: false,
    rules: async () => {
      throw new QuantError(
        QUANT_ACCOUNT_RULE_UNSET,
        "maximum leverage — the venue's margin rules read is not wired (TRADE_URL is unset); nothing is assumed",
      );
    },
  };
}

export function tradeMarginRulesPort(options: {
  readonly tradeUrl: string;
  readonly fetch?: Fetch;
  readonly timeoutMs?: number;
}): MarginRulesPort {
  const base = options.tradeUrl.replace(/\/+$/, '');
  const fetchImpl: Fetch = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  return {
    wired: true,
    async rules(symbol) {
      const asset = baseAssetOf(symbol);
      let answer: { status: number; body: unknown };
      try {
        answer = await getJson(
          fetchImpl,
          `${base}/api/v1/venue/margin-rules?base=${encodeURIComponent(asset)}`,
          options.timeoutMs ?? 10_000,
        );
      } catch (cause) {
        throw new QuantError(
          QUANT_ACCOUNT_RULE_UNSET,
          "maximum leverage — the venue's margin rules read did not answer; nothing is assumed",
          { cause },
        );
      }
      if (answer.status === 422 && codeOf(answer.body) === 'trade.venue.not_offered') {
        return { venueMarket: null, maxLeverage: null, maintenancePercent: null, test: false };
      }
      if (answer.status !== 200) {
        throw new QuantError(
          QUANT_ACCOUNT_RULE_UNSET,
          `maximum leverage — the venue's margin rules read answered ${answer.status} (${codeOf(answer.body)}); nothing is assumed`,
        );
      }
      const parsed = marginRulesAnswer.safeParse(answer.body);
      if (!parsed.success) {
        throw new QuantError(
          QUANT_ACCOUNT_RULE_UNSET,
          "maximum leverage — the venue's margin rules read answered no rules; nothing is assumed",
        );
      }
      const { maxLeverageBps, maintenanceRate } = parsed.data;
      return {
        venueMarket: parsed.data.symbol,
        maxLeverage: maxLeverageBps === null ? null : formatAmount(div(parseAmount(String(maxLeverageBps)), parseAmount('10000'), 'floor')),
        maintenancePercent:
          maintenanceRate === null ? null : formatAmount(mul(parseAmount(maintenanceRate), parseAmount('100'), 'half-up')),
        test: parsed.data.test,
      };
    },
  };
}
