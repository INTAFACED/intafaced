import { z } from 'zod';

/**
 * The strict format every idea becomes. Words, Pine and code are only ways to write it; what is confirmed, tested and run is this.
 * Numbers are decimal text: nothing here is ever a JavaScript number, except counts of candles.
 */

/** A positive decimal string. */
export const decimalSchema = z.string().regex(/^\d{1,15}(\.\d{1,8})?$/, 'a plain decimal string, as "250" or "0.05"');
/** More digits after the point, for figures the lab works out itself. */
export const figureSchema = z.string().regex(/^-?\d+(\.\d+)?$/, 'a decimal string');
export const coinSchema = z.string().regex(/^[A-Za-z0-9]{1,20}$/, 'a coin name, as BTC');
export const hashSchema = z.string().regex(/^[0-9a-f]{64}$/, 'a SHA-256 in hex');

/**
 * External: for a few minutes the venue may still list a candle without some of its trades (seen on 26 Dec 2026), and what is kept is kept for good.
 * So a UTC day is there to be tested on once it has been over for this long. Whoever asks for the last whole days counts them by this too.
 */
export const SETTLED_MS = 15 * 60_000;
export const INTERVAL_MS = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
} as const;
export type Interval = keyof typeof INTERVAL_MS;
export const intervalSchema = z.enum(['1m', '5m', '15m', '1h', '4h', '1d']);

export const PRICE_SERIES = ['open', 'high', 'low', 'close', 'volume', 'hl2', 'hlc3', 'ohlc4'] as const;
export type PriceSeries = (typeof PRICE_SERIES)[number];

/** Name of a line or an input inside one strategy. */
export const nameSchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,39}$/, 'a name: letters, digits and _');

const FUNCTION_NAMES = [
  'sma',
  'ema',
  'rma',
  'wma',
  'rsi',
  'stdev',
  'highest',
  'lowest',
  'change',
  'atr',
  'supertrend',
  'max',
  'min',
  'abs',
  'crossover',
  'crossunder',
] as const;
export type FunctionName = (typeof FUNCTION_NAMES)[number];

/** What each function takes. `length` is a whole number of candles, given as a number or an input. */
export const FUNCTIONS = {
  sma: ['series', 'length'],
  ema: ['series', 'length'],
  rma: ['series', 'length'],
  wma: ['series', 'length'],
  rsi: ['series', 'length'],
  stdev: ['series', 'length'],
  highest: ['series', 'length'],
  lowest: ['series', 'length'],
  change: ['series', 'length'],
  atr: ['length'],
  /** Over how many candles the average range is, and how many times it. Below the price while the trend is up, and above it otherwise. */
  supertrend: ['length', 'series'],
  max: ['series', 'series'],
  min: ['series', 'series'],
  abs: ['series'],
  crossover: ['series', 'series'],
  crossunder: ['series', 'series'],
} as const satisfies Record<FunctionName, readonly ('series' | 'length')[]>;
export const YES_NO_FUNCTIONS: readonly FunctionName[] = ['crossover', 'crossunder'];

export const OPERATORS = ['+', '-', '*', '/', '>', '>=', '<', '<=', '==', '!=', 'and', 'or'] as const;
export type Operator = (typeof OPERATORS)[number];

export const POSITIONS = ['long', 'short', 'flat'] as const;
/** The market's price at the entry, and the highest and lowest price since then. */
export const HELD = ['entry', 'highest', 'lowest'] as const;
/** The moment a candle closes, in UTC: the minute of the day from 0, the weekday from Monday as 1, the day of the month, and the month. */
export const CLOCKS = ['minute', 'weekday', 'date', 'month'] as const;
/** `vwap`: the average price of the day so far, weighed by volume. */
export const DAY_PRICES = ['open', 'high', 'low', 'close', 'vwap'] as const;

export type Expr =
  | { readonly num: string }
  | { readonly yes: boolean }
  | { readonly price: PriceSeries }
  | { readonly input: string }
  | { readonly line: string }
  | { readonly fn: FunctionName; readonly args: readonly Expr[] }
  | { readonly op: Operator; readonly a: Expr; readonly b: Expr }
  | { readonly not: Expr }
  | { readonly neg: Expr }
  | { readonly when: Expr; readonly so: Expr; readonly else: Expr }
  /** The value `ago` closed candles earlier. There is no way to write a later one. */
  | { readonly of: Expr; readonly ago: number }
  /** True when this is what is held at the candle's close. */
  | { readonly position: (typeof POSITIONS)[number] }
  /** Known only while something is held. Nothing is above or below it otherwise. */
  | { readonly held: (typeof HELD)[number] }
  /** The value at the close that decided the entry, for as long as the position is held. */
  | { readonly atEntry: Expr }
  | { readonly clock: (typeof CLOCKS)[number] }
  /** A price of a whole UTC day: today's so far, or that of a day before. */
  | { readonly day: (typeof DAY_PRICES)[number]; readonly ago: number };

export const MAX_LENGTH = 500;
/** Nodes in all expressions of one strategy together. */
export const MAX_NODES = 400;
export const MAX_INPUTS = 30;
export const MAX_LINES = 60;

export const exprSchema: z.ZodType<Expr> = z.lazy(() =>
  z.union([
    z.strictObject({ num: z.string().regex(/^-?\d{1,15}(\.\d{1,18})?$/) }),
    z.strictObject({ yes: z.boolean() }),
    z.strictObject({ price: z.enum(PRICE_SERIES) }),
    z.strictObject({ input: nameSchema }),
    z.strictObject({ line: nameSchema }),
    z.strictObject({ fn: z.enum(FUNCTION_NAMES), args: z.array(exprSchema).min(1).max(2) }),
    z.strictObject({ op: z.enum(OPERATORS), a: exprSchema, b: exprSchema }),
    z.strictObject({ not: exprSchema }),
    z.strictObject({ neg: exprSchema }),
    z.strictObject({ when: exprSchema, so: exprSchema, else: exprSchema }),
    z.strictObject({ of: exprSchema, ago: z.number().int().min(0).max(MAX_LENGTH) }),
    z.strictObject({ position: z.enum(POSITIONS) }),
    z.strictObject({ held: z.enum(HELD) }),
    z.strictObject({ atEntry: exprSchema }),
    z.strictObject({ clock: z.enum(CLOCKS) }),
    z.strictObject({ day: z.enum(DAY_PRICES), ago: z.number().int().min(0).max(1) }),
  ]),
);

export const inputSchema = z.strictObject({ name: nameSchema, value: z.string().regex(/^-?\d{1,15}(\.\d{1,8})?$/) });

export const rulesSchema = z.strictObject({
  kind: z.literal('rules'),
  inputs: z.array(inputSchema).max(MAX_INPUTS),
  /** Worked out in this order; a line may use the ones before it. */
  lines: z.array(z.strictObject({ name: nameSchema, is: exprSchema })).max(MAX_LINES),
  enterLong: exprSchema.optional(),
  exitLong: exprSchema.optional(),
  enterShort: exprSchema.optional(),
  exitShort: exprSchema.optional(),
});
export type Rules = z.infer<typeof rulesSchema>;

export const MAX_SOURCE = 20_000;

export const codeSchema = z.strictObject({
  kind: z.literal('code'),
  language: z.literal('javascript'),
  source: z.string().min(1).max(MAX_SOURCE),
  inputs: z.array(inputSchema).max(30),
});
export type Code = z.infer<typeof codeSchema>;

export const sizeSchema = z.union([z.strictObject({ usd: decimalSchema }), z.strictObject({ percentOfMoney: decimalSchema })]);
export type Size = z.infer<typeof sizeSchema>;

export const FORMAT = 'strategy-lab/1';

export const strategySchema = z.strictObject({
  format: z.literal(FORMAT),
  name: z.string().min(1).max(80),
  coin: coinSchema,
  interval: intervalSchema,
  signal: z.union([rulesSchema, codeSchema]),
  size: sizeSchema,
  /** How far from the entry the stop sits. Required: the runner takes no trade without one. */
  stopPercent: decimalSchema,
  /** Checked when a candle closes, in the test and on test money alike. */
  takeProfitPercent: decimalSchema.optional(),
});
export type Strategy = z.infer<typeof strategySchema>;
