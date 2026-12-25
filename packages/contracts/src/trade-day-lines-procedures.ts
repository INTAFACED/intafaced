import { z } from 'zod';
import { MAX_COMPACT_SCALE, decimalScaleOf, formatScaledDecimal, parseScaledDecimal, parseSignedInt } from './compact-decimals.js';
import { defineProcedure } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const isoTime = z.string().datetime({ offset: true });
const prices = z.array(z.string().regex(/^\d+(\.\d+)?$/));
const compactSteps = z.string().regex(/^(?:\d+(?: \d+)*)?$/);
const compactDeltas = z.string().regex(/^(?:-?\d+(?: -?\d+)*)?$/);
const compactPrices = z.string().regex(/^(?:\d+(?:\.\d+)?(?: \d+(?:\.\d+)?)*)?$/);

/** What one candle of a line holds. Hours where nothing is asked for: every screen that asks nothing counts on them. */
export const DAY_LINE_STEPS = ['1h', '30m'] as const;
export type DayLineStep = (typeof DAY_LINE_STEPS)[number];

/** Milliseconds per candle step for compact offset encoding/decoding. */
export const DAY_LINE_STEP_MS: Readonly<Record<DayLineStep, number>> = {
  '1h': 3_600_000,
  '30m': 1_800_000,
};

/** Candles in one line: the same place in each list is the same candle, oldest first. In a time that has none nobody traded. */
export const dayLineSchema = z
  .object({
    readAt: isoTime,
    openAt: z.array(isoTime),
    open: prices,
    high: prices,
    low: prices,
    close: prices,
    volume: prices,
  })
  .strict();
export type DayLine = z.infer<typeof dayLineSchema>;

/**
 * Compact exact-decimal delta wire encoding of one market's line.
 * - `from`: when the oldest candle opened; omitted when there are 0 candles.
 * - `at`: space-separated non-negative step offsets from `from`; omitted when contiguous `0 1 ... n-1`.
 * - `scale`: decimal places (0..18) used to scale `open`/`high`/`low`/`close` into exact integers.
 * - `open`: `open[0]`, then `open[i] - close[i-1]`; `close`: `close[i] - open[i]`;
 *   `high`: `high[i] - max(open[i], close[i])`; `low`: `min(open[i], close[i]) - low[i]`.
 * - `volume`: space-separated exact decimal volume strings.
 */
export const compactDayLineSchema = z
  .object({
    readAt: isoTime,
    from: isoTime.optional(),
    at: compactSteps.optional(),
    scale: z.number().int().min(0).max(MAX_COMPACT_SCALE),
    open: compactDeltas,
    high: compactDeltas,
    low: compactDeltas,
    close: compactDeltas,
    volume: compactPrices,
  })
  .strict();
export type CompactDayLine = z.infer<typeof compactDayLineSchema>;

/** `kept` is false where the service keeps no lines (TRADE_VENUE_DAY_LINES_PACE_MS is blank): read each market's candles then. */
export const dayLinesAnswer = z
  .object({
    kept: z.boolean(),
    lines: z.record(z.string(), dayLineSchema),
    compact: z.record(z.string(), compactDayLineSchema).optional(),
    asOf: isoTime.optional(),
  })
  .strict();
export type DayLines = z.infer<typeof dayLinesAnswer>;

const splitSpace = (text: string): readonly string[] => (text === '' ? [] : text.split(' '));

/** Encodes a `DayLine` into lossless exact-decimal `CompactDayLine`. Returns `null` if timestamps are off-grid or precision exceeds 18 decimals. */
export function encodeCompactDayLine(line: DayLine, stepMs: number): CompactDayLine | null {
  if (!Number.isInteger(stepMs) || stepMs <= 0) return null;
  const n = line.openAt.length;
  if (line.open.length !== n || line.high.length !== n || line.low.length !== n || line.close.length !== n || line.volume.length !== n) {
    return null;
  }
  if (n === 0) {
    return { readAt: line.readAt, scale: 0, open: '', high: '', low: '', close: '', volume: '' };
  }
  const from = line.openAt[0];
  if (from === undefined) return null;
  const fromMs = Date.parse(from);
  if (!Number.isFinite(fromMs)) return null;
  const steps: number[] = [];
  let contiguous = true;
  for (let i = 0; i < n; i += 1) {
    const rawOpenAt = line.openAt[i];
    if (rawOpenAt === undefined) return null;
    const t = Date.parse(rawOpenAt);
    if (!Number.isFinite(t)) return null;
    const diff = t - fromMs;
    if (diff < 0 || diff % stepMs !== 0) return null;
    const step = diff / stepMs;
    if (!Number.isSafeInteger(step)) return null;
    if (step !== i) contiguous = false;
    steps.push(step);
  }
  const scale = decimalScaleOf([...line.open, ...line.high, ...line.low, ...line.close]);
  if (scale === null) return null;

  const openDeltas: string[] = [];
  const highDeltas: string[] = [];
  const lowDeltas: string[] = [];
  const closeDeltas: string[] = [];
  let prevClose = 0n;
  for (let i = 0; i < n; i += 1) {
    const [oRaw, hRaw, lRaw, cRaw] = [line.open[i], line.high[i], line.low[i], line.close[i]];
    if (oRaw === undefined || hRaw === undefined || lRaw === undefined || cRaw === undefined) return null;
    const o = parseScaledDecimal(oRaw, scale);
    const h = parseScaledDecimal(hRaw, scale);
    const l = parseScaledDecimal(lRaw, scale);
    const c = parseScaledDecimal(cRaw, scale);
    if (o === null || h === null || l === null || c === null) return null;
    const dOpen = i === 0 ? o : o - prevClose;
    const dClose = c - o;
    const top = o >= c ? o : c;
    const bot = o <= c ? o : c;
    openDeltas.push(dOpen.toString());
    closeDeltas.push(dClose.toString());
    highDeltas.push((h - top).toString());
    lowDeltas.push((bot - l).toString());
    prevClose = c;
  }
  return {
    readAt: line.readAt,
    from,
    ...(contiguous ? {} : { at: steps.join(' ') }),
    scale,
    open: openDeltas.join(' '),
    high: highDeltas.join(' '),
    low: lowDeltas.join(' '),
    close: closeDeltas.join(' '),
    volume: line.volume.join(' '),
  };
}

/** Decodes a `CompactDayLine` back into an exact `DayLine`. Returns `null` if lists are mismatched or malformed. */
export function decodeCompactDayLine(compact: CompactDayLine, stepMs: number): DayLine | null {
  if (!Number.isInteger(stepMs) || stepMs <= 0) return null;
  if (!Number.isInteger(compact.scale) || compact.scale < 0 || compact.scale > MAX_COMPACT_SCALE) return null;
  const openDeltas = splitSpace(compact.open);
  const highDeltas = splitSpace(compact.high);
  const lowDeltas = splitSpace(compact.low);
  const closeDeltas = splitSpace(compact.close);
  const volume = [...splitSpace(compact.volume)];
  const n = openDeltas.length;
  if (highDeltas.length !== n || lowDeltas.length !== n || closeDeltas.length !== n || volume.length !== n) return null;
  if (n === 0) {
    if (compact.at !== undefined && compact.at !== '') return null;
    return { readAt: compact.readAt, openAt: [], open: [], high: [], low: [], close: [], volume: [] };
  }
  if (compact.from === undefined) return null;
  const fromMs = Date.parse(compact.from);
  if (!Number.isFinite(fromMs)) return null;
  const atSteps = compact.at === undefined ? null : splitSpace(compact.at);
  if (atSteps !== null && atSteps.length !== n) return null;

  const openAt: string[] = [];
  const open: string[] = [];
  const high: string[] = [];
  const low: string[] = [];
  const close: string[] = [];
  let prevClose = 0n;
  for (let i = 0; i < n; i += 1) {
    const stepRaw = atSteps === null ? undefined : atSteps[i];
    if (atSteps !== null && stepRaw === undefined) return null;
    const step = stepRaw === undefined ? i : Number(stepRaw);
    if (!Number.isSafeInteger(step) || step < 0) return null;
    openAt.push(new Date(fromMs + step * stepMs).toISOString());
    const [oRaw, hRaw, lRaw, cRaw] = [openDeltas[i], highDeltas[i], lowDeltas[i], closeDeltas[i]];
    if (oRaw === undefined || hRaw === undefined || lRaw === undefined || cRaw === undefined) return null;
    const dOpen = parseSignedInt(oRaw);
    const dHigh = parseSignedInt(hRaw);
    const dLow = parseSignedInt(lRaw);
    const dClose = parseSignedInt(cRaw);
    if (dOpen === null || dHigh === null || dLow === null || dClose === null) return null;
    const o = i === 0 ? dOpen : prevClose + dOpen;
    const c = o + dClose;
    const top = o >= c ? o : c;
    const bot = o <= c ? o : c;
    const h = top + dHigh;
    const l = bot - dLow;
    open.push(formatScaledDecimal(o, compact.scale));
    high.push(formatScaledDecimal(h, compact.scale));
    low.push(formatScaledDecimal(l, compact.scale));
    close.push(formatScaledDecimal(c, compact.scale));
    prevClose = c;
  }
  return { readAt: compact.readAt, openAt, open, high, low, close, volume };
}

export const TRADE_DAY_LINES = defineProcedure({
  ...base,
  name: 'trade.facts.dayLines',
  kind: 'query',
  path: 'facts.dayLines',
  access: { caller: 'public' },
  refusals: {},
  input: z
    .object({
      every: z.enum(DAY_LINE_STEPS).optional(),
      compact: z.boolean().optional(),
    })
    .strict()
    .optional(),
  output: dayLinesAnswer,
  samples: [
    { verdict: 'accept' },
    { verdict: 'accept', input: { every: '30m' } },
    { verdict: 'accept', input: { every: '30m', compact: true } },
    { verdict: 'refuse', input: { every: '1m' } },
  ],
});
