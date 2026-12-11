import { z } from 'zod';
import { decimalString, tradingScheduleSchema, type TradingSchedule } from './instruments.js';

export const DATAFEED_INTERVALS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '6h', '12h', '1d', '3d', '1w', '1M'] as const;
export type DatafeedInterval = (typeof DATAFEED_INTERVALS)[number];
export const datafeedIntervalSchema = z.enum(DATAFEED_INTERVALS);

export const DATAFEED_INTERVAL_MS: Readonly<Record<DatafeedInterval, number>> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '6h': 21_600_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '3d': 259_200_000,
  '1w': 604_800_000,
  '1M': 2_592_000_000,
};

export const DATAFEED_ERROR_CODES = {
  unknownSymbol: 'trade.market_not_found',
  intervalUnsupported: 'trade.datafeed.interval_unsupported',
  tickSizeUnset: 'trade.datafeed.tick_size_unset',
  badFill: 'trade.datafeed.bad_fill',
} as const;
export type DatafeedErrorCode = (typeof DATAFEED_ERROR_CODES)[keyof typeof DATAFEED_ERROR_CODES];

export class DatafeedError extends Error {
  constructor(
    readonly code: DatafeedErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'DatafeedError';
  }
}

export function parseDatafeedInterval(input: unknown): DatafeedInterval {
  const parsed = datafeedIntervalSchema.safeParse(input);
  if (!parsed.success) {
    throw new DatafeedError(DATAFEED_ERROR_CODES.intervalUnsupported, `interval ${JSON.stringify(input)} is not in the datafeed contract`);
  }
  return parsed.data;
}

export function bucketStart(interval: DatafeedInterval, atMs: number): number {
  const width = DATAFEED_INTERVAL_MS[interval];
  return Math.floor(atMs / width) * width;
}

export const datafeedListingSchema = z
  .object({
    symbol: z.string().min(1),
    base: z.string().min(1),
    quote: z.string().min(1),
    type: z.enum(['spot', 'swap', 'future', 'option']),
    active: z.boolean(),
    tickSize: decimalString.nullable(),
    schedule: tradingScheduleSchema.nullable(),
  })
  .strict();
export type DatafeedListing = z.infer<typeof datafeedListingSchema>;

export type DatafeedSession =
  | { kind: 'continuous'; label: '24/7' }
  | { kind: 'sessions'; timezone: string; schedule: Extract<TradingSchedule, { kind: 'sessions' }> }
  | { kind: 'hours_not_published' };

export interface DatafeedPriceFormat {
  pricePrecision: number;
  minMove: string;
}

export interface ResolvedSymbol {
  symbol: string;
  base: string;
  quote: string;
  type: DatafeedListing['type'];
  listed: boolean;
  session: DatafeedSession;
  timezone: string | null;
  priceFormat: DatafeedPriceFormat;
  intervals: readonly DatafeedInterval[];
  hasTickCount: false;
}

export function priceFormatFromTick(tickSize: string | null | undefined): DatafeedPriceFormat {
  if (tickSize == null || tickSize.trim() === '' || !/^\d+(\.\d+)?$/.test(tickSize) || /^0+(\.0+)?$/.test(tickSize)) {
    throw new DatafeedError(DATAFEED_ERROR_CODES.tickSizeUnset, 'tick size is unset — refuse to invent a price format');
  }
  const frac = tickSize.includes('.') ? tickSize.split('.')[1]!.replace(/0+$/, '') : '';
  return { pricePrecision: frac.length, minMove: tickSize };
}

export function resolveSymbol(symbol: string, listing: DatafeedListing | null | undefined): ResolvedSymbol {
  if (!listing || listing.symbol !== symbol) {
    throw new DatafeedError(DATAFEED_ERROR_CODES.unknownSymbol, `symbol ${symbol} is not listed`);
  }
  const priceFormat = priceFormatFromTick(listing.tickSize);
  let session: DatafeedSession;
  let timezone: string | null;
  if (listing.schedule === null) {
    session = { kind: 'hours_not_published' };
    timezone = null;
  } else if (listing.schedule.kind === 'continuous') {
    session = { kind: 'continuous', label: '24/7' };
    timezone = 'Etc/UTC';
  } else {
    session = { kind: 'sessions', timezone: listing.schedule.timezone, schedule: listing.schedule };
    timezone = listing.schedule.timezone;
  }
  return {
    symbol: listing.symbol,
    base: listing.base,
    quote: listing.quote,
    type: listing.type,
    listed: listing.active,
    session,
    timezone,
    priceFormat,
    intervals: DATAFEED_INTERVALS,
    hasTickCount: false,
  };
}

export const takerFillSchema = z
  .object({
    atMs: z.number().int().nonnegative(),
    sequence: z.number().int().nonnegative(),
    price: decimalString,
    amount: decimalString,
  })
  .strict();
export type TakerFill = z.infer<typeof takerFillSchema>;

export const datafeedBarSchema = z
  .object({
    time: z.number().int().nonnegative(),
    open: decimalString,
    high: decimalString,
    low: decimalString,
    close: decimalString,
    volume: decimalString,
    tickCount: z.null(),
    spread: z.null(),
  })
  .strict();
export type DatafeedBar = z.infer<typeof datafeedBarSchema>;

function fracDigits(v: string): number {
  const i = v.indexOf('.');
  return i < 0 ? 0 : v.length - i - 1;
}
function toScaled(v: string, scale: number): bigint {
  const [w, f = ''] = v.split('.');
  return BigInt(w! + f) * 10n ** BigInt(scale - f.length);
}
function fromScaled(n: bigint, scale: number): string {
  if (scale === 0) return n.toString();
  const s = n.toString().padStart(scale + 1, '0');
  return `${s.slice(0, -scale)}.${s.slice(-scale)}`;
}

export function barsFromFills(
  interval: DatafeedInterval,
  fills: readonly TakerFill[],
  market: { tickSize: string; lotSize: string },
): DatafeedBar[] {
  const pScale = priceFormatFromTick(market.tickSize).pricePrecision;
  const aScale = priceFormatFromTick(market.lotSize).pricePrecision;
  for (const f of fills) {
    const ok = takerFillSchema.safeParse(f);
    if (!ok.success || fracDigits(f.price.replace(/0+$/, '')) > pScale || fracDigits(f.amount.replace(/0+$/, '')) > aScale) {
      throw new DatafeedError(DATAFEED_ERROR_CODES.badFill, 'fill carries a non-decimal value or more precision than the market tick/lot');
    }
  }
  const sorted = [...fills].sort((a, b) => a.sequence - b.sequence);
  const buckets = new Map<number, { o: bigint; h: bigint; l: bigint; c: bigint; v: bigint }>();
  for (const f of sorted) {
    const t = bucketStart(interval, f.atMs);
    const p = toScaled(f.price.includes('.') ? f.price.replace(/0+$/, '').replace(/\.$/, '') : f.price, pScale);
    const a = toScaled(f.amount.includes('.') ? f.amount.replace(/0+$/, '').replace(/\.$/, '') : f.amount, aScale);
    const cur = buckets.get(t);
    if (!cur) buckets.set(t, { o: p, h: p, l: p, c: p, v: a });
    else {
      if (p > cur.h) cur.h = p;
      if (p < cur.l) cur.l = p;
      cur.c = p;
      cur.v += a;
    }
  }
  return [...buckets.entries()]
    .sort(([x], [y]) => x - y)
    .map(([time, b]) => ({
      time,
      open: fromScaled(b.o, pScale),
      high: fromScaled(b.h, pScale),
      low: fromScaled(b.l, pScale),
      close: fromScaled(b.c, pScale),
      volume: fromScaled(b.v, aScale),
      tickCount: null,
      spread: null,
    }));
}

export const datafeedConfigSchema = z
  .object({
    intervals: z.array(datafeedIntervalSchema).readonly(),
    supportsMarks: z.literal(false),
    supportsTickCount: z.literal(false),
  })
  .strict();
export type DatafeedConfig = z.infer<typeof datafeedConfigSchema>;

export const DATAFEED_CONFIG: DatafeedConfig = { intervals: DATAFEED_INTERVALS, supportsMarks: false, supportsTickCount: false };

export const datafeedQuoteSchema = z
  .object({
    symbol: z.string().min(1),
    last: decimalString.nullable(),
    bid: decimalString.nullable(),
    ask: decimalString.nullable(),
  })
  .strict();
export type DatafeedQuote = z.infer<typeof datafeedQuoteSchema>;

const sessionsScheduleSchema = tradingScheduleSchema.options[1];

export const resolvedSymbolSchema = z
  .object({
    symbol: z.string().min(1),
    base: z.string().min(1),
    quote: z.string().min(1),
    type: z.enum(['spot', 'swap', 'future', 'option']),
    listed: z.boolean(),
    session: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('continuous'), label: z.literal('24/7') }).strict(),
      z.object({ kind: z.literal('sessions'), timezone: z.string().min(3), schedule: sessionsScheduleSchema }).strict(),
      z.object({ kind: z.literal('hours_not_published') }).strict(),
    ]),
    timezone: z.string().nullable(),
    priceFormat: z.object({ pricePrecision: z.number().int().nonnegative(), minMove: decimalString }).strict(),
    intervals: z.array(datafeedIntervalSchema).readonly(),
    hasTickCount: z.literal(false),
  })
  .strict();

export interface Datafeed {
  onReady(): Promise<DatafeedConfig>;
  resolveSymbol(symbol: string): Promise<ResolvedSymbol>;
  getBars(symbol: string, interval: DatafeedInterval, range: { fromMs: number; toMs: number }): Promise<DatafeedBar[]>;
  subscribeBars(symbol: string, interval: DatafeedInterval, onBar: (bar: DatafeedBar) => void): () => void;
  getQuotes(symbols: readonly string[]): Promise<DatafeedQuote[]>;
}
