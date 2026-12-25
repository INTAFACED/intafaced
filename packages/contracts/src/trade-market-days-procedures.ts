import { z } from 'zod';
import { MAX_COMPACT_SCALE, decimalScaleOf, formatScaledDecimal, parseScaledDecimal, parseSignedInt } from './compact-decimals.js';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const isoTime = z.string().datetime({ offset: true });
const price = z.string().regex(/^\d+(\.\d+)?$/);
const pricedAt = z.object({ at: isoTime, price }).strict();
const compactClose = z.string().regex(/^(?:(?:-?\d+|-)(?: (?:-?\d+|-))*)?$/);

/** What one market did on the UTC days that are over. */
export const marketDaysSchema = z
  .object({
    /** The day the first price in `close` belongs to. */
    firstDay: isoTime,
    /** What it closed at on each day, oldest first. Null: nobody traded that day. */
    close: z.array(price.nullable()),
    /** The first day it traded here. */
    since: isoTime,
    /** The highest price it ever had here, on the days that are over. */
    top: pricedAt,
    /** What it cost seven times 24 hours ago, to the hour. Null while nobody knows. */
    weekAgo: pricedAt.nullable(),
  })
  .strict();
export type MarketDays = z.infer<typeof marketDaysSchema>;

/** Compact exact-decimal delta encoding of `MarketDays`. `-` stands for a day with no trade (`null`). */
export const compactMarketDaysSchema = z
  .object({
    firstDay: isoTime,
    scale: z.number().int().min(0).max(MAX_COMPACT_SCALE),
    close: compactClose,
    since: isoTime,
    top: pricedAt,
    weekAgo: pricedAt.nullable(),
  })
  .strict();
export type CompactMarketDays = z.infer<typeof compactMarketDaysSchema>;

/** `kept` is false where the service keeps none. A market that isn't here hasn't been read yet, and nobody knows its past. */
export const marketDaysAnswer = z
  .object({
    kept: z.boolean(),
    markets: z.record(z.string(), marketDaysSchema),
    compact: z.record(z.string(), compactMarketDaysSchema).optional(),
  })
  .strict();
export type EveryMarketsDays = z.infer<typeof marketDaysAnswer>;

/** Encodes daily closes into exact scaled integer deltas (`-` for null). Returns `null` if any close exceeds 18 decimals or is malformed. */
export function encodeCompactMarketCloses(closes: readonly (string | null)[]): { readonly scale: number; readonly close: string } | null {
  const scale = decimalScaleOf(closes);
  if (scale === null) return null;
  const tokens: string[] = [];
  let prev: bigint | null = null;
  for (const item of closes) {
    if (item === null) {
      tokens.push('-');
      continue;
    }
    const v = parseScaledDecimal(item, scale);
    if (v === null) return null;
    tokens.push(prev === null ? v.toString() : (v - prev).toString());
    prev = v;
  }
  return { scale, close: tokens.join(' ') };
}

/** Encodes a `MarketDays` record into lossless `CompactMarketDays`. Returns `null` if any close cannot be encoded losslessly. */
export function encodeCompactMarketDays(one: MarketDays): CompactMarketDays | null {
  const encoded = encodeCompactMarketCloses(one.close);
  if (encoded === null) return null;
  return {
    firstDay: one.firstDay,
    scale: encoded.scale,
    close: encoded.close,
    since: one.since,
    top: one.top,
    weekAgo: one.weekAgo,
  };
}

/** Decodes a `CompactMarketDays` record back into an exact `MarketDays`. Returns `null` on malformed input. */
export function decodeCompactMarketDays(one: CompactMarketDays): MarketDays | null {
  if (!Number.isInteger(one.scale) || one.scale < 0 || one.scale > MAX_COMPACT_SCALE) return null;
  const tokens = one.close === '' ? [] : one.close.split(' ');
  const close: (string | null)[] = [];
  let prev: bigint | null = null;
  for (const token of tokens) {
    if (token === '-') {
      close.push(null);
      continue;
    }
    const delta = parseSignedInt(token);
    if (delta === null) return null;
    const v: bigint = prev === null ? delta : prev + delta;
    prev = v;
    close.push(formatScaledDecimal(v, one.scale));
  }
  return { firstDay: one.firstDay, close, since: one.since, top: one.top, weekAgo: one.weekAgo };
}

/** The last three months of every market in one answer, the same for everybody. */
export const TRADE_MARKET_DAYS = defineProcedure({
  ...base,
  name: 'trade.facts.marketDays',
  kind: 'query',
  path: 'facts.marketDays',
  access: { caller: 'public' },
  refusals: {},
  input: z.object({ compact: z.boolean().optional() }).strict().optional(),
  output: marketDaysAnswer,
  samples: [{ verdict: 'accept' }, { verdict: 'accept', input: { compact: true } }, { verdict: 'refuse', input: { compact: 'yes' } }],
});
