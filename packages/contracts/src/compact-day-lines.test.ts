import { brotliCompressSync, constants as zlibConstants } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { decimalScaleOf, formatScaledDecimal, parseScaledDecimal } from './compact-decimals.js';
import {
  DAY_LINE_STEP_MS,
  compactDayLineSchema,
  decodeCompactDayLine,
  encodeCompactDayLine,
  type DayLine,
} from './trade-day-lines-procedures.js';
import {
  compactMarketDaysSchema,
  decodeCompactMarketDays,
  encodeCompactMarketDays,
  type MarketDays,
} from './trade-market-days-procedures.js';

const HALF = DAY_LINE_STEP_MS['30m'];
const HOUR = DAY_LINE_STEP_MS['1h'];
const DAY = 24 * HOUR;
const START = Date.UTC(2026, 11, 23, 10, 0, 0);

describe('exact decimal scaling helpers', () => {
  // Catches: floating-point rounding or BigInt digit loss on extreme magnitudes, tiny decimals, negatives, and zeros.
  it('round-trips huge numbers, tiny 18-decimal values, zeros, and negative values with zero digit loss', () => {
    const cases = [
      '0',
      '1',
      '0.00001234',
      '0.000000000000000001',
      '-0.000000000000000001',
      '-42.5',
      '99999999999999999999.123456789012345678',
      '-99999999999999999999.123456789012345678',
      '1000000000000',
    ];
    const scale = decimalScaleOf(cases);
    expect(scale).toBe(18);
    for (const value of cases) {
      const parsed = parseScaledDecimal(value, scale!);
      expect(parsed).not.toBeNull();
      expect(formatScaledDecimal(parsed!, scale!)).toBe(value);
    }
    expect(parseScaledDecimal('-0', 0)).toBe(0n);
    expect(formatScaledDecimal(0n, 18)).toBe('0');
    expect(decimalScaleOf(['0.0000000000000000001'])).toBeNull(); // 19 decimals exceeds MAX_COMPACT_SCALE
    expect(parseScaledDecimal('1e5', 0)).toBeNull();
  });
});

describe('compact dayLines codec', () => {
  // Catches: any digit lost, gap dropped, or non-standard OHLC candle corrupted by compact encoding.
  it('preserves every candle bit-for-bit across huge numbers, tiny decimals, zeros, quiet gaps, and negative deltas', () => {
    const line: DayLine = {
      readAt: new Date(START + 6 * HALF + 600_000).toISOString(),
      openAt: [0, 1, 4, 5].map((step) => new Date(START + step * HALF).toISOString()),
      open: ['0.00001234', '0.00001234', '99999999999999999.123456789012345678', '0'],
      high: ['0.000013', '0.00001234', '99999999999999999.999999999999999999', '0.000000000000000001'],
      low: ['0.000012', '0.00001234', '0.000000000000000001', '0'],
      close: ['0.00001234', '0.00001234', '0', '0'],
      volume: ['0', '12345678901234.000000000000000001', '0.00001234', '0'],
    };
    const compact = encodeCompactDayLine(line, HALF);
    expect(compact).not.toBeNull();
    expect(compactDayLineSchema.parse(compact)).toEqual(compact);
    expect(compact!.at).toBe('0 1 4 5');
    expect(decodeCompactDayLine(compact!, HALF)).toEqual(line);
  });

  // Catches: contiguous candles wasting bytes on `at`, empty or 1-candle lines breaking, or legacy 1h lines losing spacing.
  it('omits `at` when contiguous, handles 0- and 1-candle lines, and preserves legacy 1h lines in 30m step units', () => {
    const empty: DayLine = { readAt: new Date(START).toISOString(), openAt: [], open: [], high: [], low: [], close: [], volume: [] };
    const compactEmpty = encodeCompactDayLine(empty, HALF)!;
    expect(compactDayLineSchema.parse(compactEmpty)).toEqual(compactEmpty);
    expect(compactEmpty.from).toBeUndefined();
    expect(decodeCompactDayLine(compactEmpty, HALF)).toEqual(empty);

    const single: DayLine = {
      readAt: new Date(START + 60_000).toISOString(),
      openAt: [new Date(START).toISOString()],
      open: ['0'],
      high: ['0'],
      low: ['0'],
      close: ['0'],
      volume: ['0'],
    };
    const compactSingle = encodeCompactDayLine(single, HALF)!;
    expect(compactSingle.at).toBeUndefined();
    expect(decodeCompactDayLine(compactSingle, HALF)).toEqual(single);

    const legacyHourly: DayLine = {
      readAt: new Date(START + 4 * HOUR).toISOString(),
      openAt: [0, 1, 2].map((h) => new Date(START + h * HOUR).toISOString()),
      open: ['100', '98.5', '101.25'],
      high: ['102', '101.25', '101.25'],
      low: ['98', '97.75', '99'],
      close: ['98.5', '101.25', '99.5'],
      volume: ['10', '20.5', '0'],
    };
    const compactLegacyIn30m = encodeCompactDayLine(legacyHourly, HALF)!;
    expect(compactLegacyIn30m.at).toBe('0 2 4');
    expect(decodeCompactDayLine(compactLegacyIn30m, HALF)).toEqual(legacyHourly);
  });

  // Catches: non-standard OHLC ordering (high < open or low > close) or malformed/mismatched wire lists silently misaligning candles.
  it('round-trips inverted high/low without corruption and rejects off-grid timestamps or mismatched lengths', () => {
    const inverted: DayLine = {
      readAt: new Date(START + HOUR).toISOString(),
      openAt: [new Date(START).toISOString()],
      open: ['100'],
      high: ['99'],
      low: ['101'],
      close: ['100'],
      volume: ['1'],
    };
    const encoded = encodeCompactDayLine(inverted, HALF)!;
    expect(decodeCompactDayLine(encoded, HALF)).toEqual(inverted);

    const offGrid: DayLine = {
      ...inverted,
      openAt: [new Date(START).toISOString(), new Date(START + 15 * 60_000).toISOString()],
      open: ['100', '101'],
      high: ['100', '101'],
      low: ['100', '101'],
      close: ['100', '101'],
      volume: ['1', '1'],
    };
    expect(encodeCompactDayLine(offGrid, HALF)).toBeNull();
    expect(decodeCompactDayLine({ ...encoded, close: '0 0' }, HALF)).toBeNull();
  });
});

describe('compact marketDays codec', () => {
  // Catches: null gap days colliding with negative deltas, all-null histories, or decimal precision loss.
  it('preserves null gaps, negative deltas, zero, tiny decimals, and huge numbers identically', () => {
    const days: MarketDays = {
      firstDay: new Date(START - 5 * DAY).toISOString(),
      close: [null, '0.00001234', null, '0.000012', '0', '99999999999999999.123456789012345678', null],
      since: '2024-01-01T00:00:00.000Z',
      top: { at: '2026-12-20T00:00:00.000Z', price: '99999999999999999.123456789012345678' },
      weekAgo: { at: '2026-12-16T10:00:00.000Z', price: '0.00001234' },
    };
    const compact = encodeCompactMarketDays(days);
    expect(compact).not.toBeNull();
    expect(compactMarketDaysSchema.parse(compact)).toEqual(compact);
    expect(decodeCompactMarketDays(compact!)).toEqual(days);

    const allNull: MarketDays = { ...days, close: [null, null], weekAgo: null };
    const compactNull = encodeCompactMarketDays(allNull)!;
    expect(compactNull.close).toBe('- -');
    expect(decodeCompactMarketDays(compactNull)).toEqual(allNull);
  });
});

describe('measured wire byte reduction on a 200-market fixture', () => {
  it('slashes raw and Brotli bytes across 200 markets for dayLines and marketDays with 100% lossless decoding', () => {
    let seed = 1337;
    const rand = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
    const fmt = (n: number, d: number) => n.toFixed(d).replace(/\.?0+$/, '');

    const raw30mLines: Record<string, DayLine> = {};
    const compact30mLines: Record<string, ReturnType<typeof encodeCompactDayLine>> = {};
    const rawDaysMarkets: Record<string, MarketDays> = {};
    const compactDaysMarkets: Record<string, ReturnType<typeof encodeCompactMarketDays>> = {};

    for (let m = 0; m < 200; m += 1) {
      const symbol = `M${m}-PERP`;
      const readAt = new Date(START + 50 * HALF + Math.floor(rand() * 10) * 60_000).toISOString();
      const base = Math.pow(10, rand() * 7 - 3);
      const decs = base >= 1000 ? 1 : base >= 10 ? 3 : base >= 0.1 ? 5 : 7;
      let price = base;
      const openAt: string[] = [];
      const open: string[] = [];
      const high: string[] = [];
      const low: string[] = [];
      const close: string[] = [];
      const volume: string[] = [];
      let prevClose: number | null = null;
      for (let i = 0; i < 50; i += 1) {
        if (i > 0 && i < 49 && rand() < 0.04) continue;
        const o = prevClose !== null && rand() < 0.92 ? prevClose : price;
        const c = Math.max(1e-7, o * (1 + (rand() - 0.5) * 0.015));
        const flat = rand() < 0.12;
        const h = flat ? Math.max(o, c) : Math.max(o, c) * (1 + rand() * 0.006);
        const l = flat ? Math.min(o, c) : Math.min(o, c) * (1 - rand() * 0.006);
        const v = rand() < 0.05 ? 0 : rand() * 50_000;
        openAt.push(new Date(START + i * HALF).toISOString());
        open.push(fmt(o, decs));
        high.push(fmt(h, decs));
        low.push(fmt(l, decs));
        close.push(fmt(c, decs));
        volume.push(fmt(v, 4));
        prevClose = Number(close.at(-1));
        price = prevClose;
      }
      const line: DayLine = { readAt, openAt, open, high, low, close, volume };
      raw30mLines[symbol] = line;
      const encodedLine = encodeCompactDayLine(line, HALF);
      expect(encodedLine).not.toBeNull();
      expect(decodeCompactDayLine(encodedLine!, HALF)).toEqual(line);
      compact30mLines[symbol] = encodedLine;

      const closes: (string | null)[] = [];
      let dp = base;
      for (let d = 0; d < 92; d += 1) {
        if (rand() < 0.03) {
          closes.push(null);
          continue;
        }
        dp = Math.max(1e-7, dp * (1 + (rand() - 0.5) * 0.08));
        closes.push(fmt(dp, decs));
      }
      const md: MarketDays = {
        firstDay: new Date(START - 92 * DAY).toISOString(),
        close: closes,
        since: '2024-01-15T00:00:00.000Z',
        top: { at: '2026-11-10T00:00:00.000Z', price: fmt(base * 1.8, decs) },
        weekAgo: { at: new Date(START - 7 * DAY).toISOString(), price: fmt(base * 0.96, decs) },
      };
      rawDaysMarkets[symbol] = md;
      const encodedDays = encodeCompactMarketDays(md);
      expect(encodedDays).not.toBeNull();
      expect(decodeCompactMarketDays(encodedDays!)).toEqual(md);
      compactDaysMarkets[symbol] = encodedDays;
    }

    const bytes = (payload: unknown) => {
      const raw = Buffer.from(JSON.stringify(payload));
      const br = brotliCompressSync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4 } });
      return { raw: raw.length, br: br.length };
    };

    const beforeLines = bytes({ kept: true, lines: raw30mLines });
    const afterLines = bytes({ kept: true, asOf: new Date(START + 50 * HALF).toISOString(), lines: {}, compact: compact30mLines });
    const beforeDays = bytes({ kept: true, markets: rawDaysMarkets });
    const afterDays = bytes({ kept: true, markets: {}, compact: compactDaysMarkets });

    // Compact encoding cuts >60% raw and >30% Brotli on dayLines, and >35% raw and >30% Brotli on marketDays
    expect(afterLines.raw).toBeLessThan(beforeLines.raw * 0.4);
    expect(afterLines.br).toBeLessThan(beforeLines.br * 0.7);
    expect(afterDays.raw).toBeLessThan(beforeDays.raw * 0.65);
    expect(afterDays.br).toBeLessThan(beforeDays.br * 0.7);
  });
});
