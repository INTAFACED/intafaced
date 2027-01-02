import { z } from 'zod';
import { compare, parseAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import { EVERY_MARKET, type RunLimits } from './run-limits.js';
import type { NewTerms } from './signal-store.js';

const money = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,18})?$/)
  .transform((value) => parseAmount(value))
  .refine((value) => compare(value, ZERO) > 0, 'must be above zero');
const symbol = z.string().regex(/^\S{1,64}$/);

export const runLimitsSchema = z.strictObject({
  maxOrder: money,
  maxOpen: money,
  maxLeverage: money,
  dailyLoss: money,
  totalLoss: money,
  ordersPerMinute: z.number().int().min(1).max(60),
  markets: z.array(symbol).min(1).max(20),
});

const name = z.string().trim().min(1).max(80);
const stopPercent = money.refine((value) => compare(value, parseAmount('50')) <= 0, 'a stop is at most 50% away');
const isItsOwn = (times: Amount) => compare(times, parseAmount('1')) <= 0;
const ideaSchema = z
  .strictObject({
    name,
    symbol,
    intervalMs: z.number().int().min(60_000).max(604_800_000),
    orderValue: money,
    stopPercent,
    source: z.enum(['strategy', 'alert']),
    testId: z.string().max(100).nullable().default(null),
    endsAt: z.iso
      .datetime()
      .transform((at) => new Date(at))
      .optional(),
    beside: z.array(z.string().uuid().toLowerCase()).max(100).default([]),
    limits: runLimitsSchema,
  })
  .refine((start) => start.limits.markets.includes(start.symbol), {
    path: ['limits', 'markets'],
    message: 'the market it trades is not allowed',
  });
/** Follows a trader: what one trade is worth and in which market is theirs, and everything it may do is in the terms its person said yes to. */
const traderSchema = z.strictObject({
  name,
  source: z.literal('trader'),
  followId: z.string().uuid(),
  trader: z
    .string()
    .toLowerCase()
    .regex(/^0x[0-9a-f]{40}$/),
  money,
  stopPercent,
  perMarket: money.refine(isItsOwn, 'one market takes no more than the money it has'),
  agreed: z.looseObject({}),
  limits: runLimitsSchema.extend({
    maxLeverage: money.refine(isItsOwn, 'it trades with its own money only'),
    markets: z.tuple([z.literal(EVERY_MARKET)]),
  }),
});

export interface SignalStart {
  readonly name: string;
  readonly terms: NewTerms;
  readonly limits: RunLimits;
  /** The runs of the same test that its person saw standing. Any other one that stands is the answer. */
  readonly beside: readonly string[];
}

export function signalStartOf(raw: unknown): SignalStart | { readonly problem: string; readonly field: string } {
  const isTrader = typeof raw === 'object' && raw !== null && 'source' in raw && raw.source === 'trader';
  const read = isTrader ? traderSchema.safeParse(raw) : ideaSchema.safeParse(raw);
  if (!read.success) {
    const [issue] = read.error.issues;
    return { problem: issue?.message ?? 'not a start of a strategy', field: ['signal', ...(issue?.path ?? [])].join('.') };
  }
  const { name, limits, ...terms } = read.data;
  if (!('beside' in terms)) return { name, terms, limits, beside: [] };
  const { beside, ...idea } = terms;
  return { name, terms: idea, limits, beside };
}

/** Owner value `TRADE_STRATEGY_MAX_ORDER_NOTIONAL`. */
export function strategyOrderBound(raw: string): Amount | null {
  const text = raw.trim();
  if (text === '') return null;
  const read = money.safeParse(text);
  if (!read.success) throw new Error(`TRADE_STRATEGY_MAX_ORDER_NOTIONAL must be an amount above zero, not ${JSON.stringify(raw)}`);
  return read.data;
}
