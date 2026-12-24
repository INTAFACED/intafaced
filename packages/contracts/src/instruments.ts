import { z } from 'zod';
import { PLANES, type Plane } from '@intafaced/config/modules';

export const decimalString = z
  .string({ error: (issue) => (issue.input === undefined ? undefined : 'JS number refused — amounts are decimal strings') })
  .regex(/^\d+(\.\d{1,18})?$/, 'amounts are positive decimal strings with at most 18 decimal places');

export const positiveDecimal = decimalString.refine((v) => /[1-9]/.test(v), 'must be greater than zero');

function scaledQty(value: string): bigint {
  const [whole = '0', frac = ''] = value.split('.');
  return BigInt(whole) * 10n ** 18n + BigInt(frac.padEnd(18, '0') || '0');
}

export const instrumentIdSchema = z
  .string()
  .regex(/^[A-Z0-9]{2,16}-[A-Z0-9]{2,16}$/, 'instrument ids are BASE-QUOTE in upper case')
  .brand<'InstrumentId'>();
export type InstrumentId = z.infer<typeof instrumentIdSchema>;

export const ASSET_CLASSES = ['crypto', 'commodity', 'forex'] as const;
export const assetClassSchema = z.enum(ASSET_CLASSES);
export type AssetClass = z.infer<typeof assetClassSchema>;

export const INSTRUMENT_UNITS = ['unit', 'troy_ounce', 'barrel', 'mmbtu'] as const;
export const instrumentUnitSchema = z.enum(INSTRUMENT_UNITS);
export type InstrumentUnit = z.infer<typeof instrumentUnitSchema>;

export const instrumentKindSchema = z.enum(['spot', 'futures', 'options']);
export type InstrumentKind = z.infer<typeof instrumentKindSchema>;

export const instrumentStatusSchema = z.enum(['pending', 'active', 'halted', 'delisted']);
export type InstrumentStatus = z.infer<typeof instrumentStatusSchema>;

export const quoteConventionSchema = z.object({
  priceAsset: z.string().min(2).max(16),
  unit: instrumentUnitSchema,
  unitSize: positiveDecimal,
  pipSize: positiveDecimal.nullable(),
});
export type QuoteConvention = z.infer<typeof quoteConventionSchema>;

const timeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'session times are HH:MM, 24-hour');

const weekdaySchema = z.number().int().min(0).max(6);

export const sessionBoundarySchema = z.object({
  day: weekdaySchema,
  time: timeOfDaySchema,
});
export type SessionBoundary = z.infer<typeof sessionBoundarySchema>;

export const tradingWindowSchema = z.object({
  open: sessionBoundarySchema,
  close: sessionBoundarySchema,
});
export type TradingWindow = z.infer<typeof tradingWindowSchema>;

export const tradingScheduleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('continuous') }),
  z.object({
    kind: z.literal('sessions'),
    timezone: z.string().min(3),
    windows: z.array(tradingWindowSchema).min(1),
    holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).default([]),
  }),
]);
export type TradingSchedule = z.infer<typeof tradingScheduleSchema>;

export const CONTINUOUS: TradingSchedule = { kind: 'continuous' };

export const FX_GLOBAL: TradingSchedule = {
  kind: 'sessions',
  timezone: 'America/New_York',
  windows: [{ open: { day: 0, time: '17:00' }, close: { day: 5, time: '17:00' } }],
  holidays: [],
};

export const CME_GLOBEX: TradingSchedule = {
  kind: 'sessions',
  timezone: 'America/Chicago',
  windows: [
    { open: { day: 0, time: '17:00' }, close: { day: 1, time: '16:00' } },
    { open: { day: 1, time: '17:00' }, close: { day: 2, time: '16:00' } },
    { open: { day: 2, time: '17:00' }, close: { day: 3, time: '16:00' } },
    { open: { day: 3, time: '17:00' }, close: { day: 4, time: '16:00' } },
    { open: { day: 4, time: '17:00' }, close: { day: 5, time: '16:00' } },
  ],
  holidays: [],
};

export const TEST_SUNDAY_MINUTE: TradingSchedule = {
  kind: 'sessions',
  timezone: 'UTC',
  windows: [{ open: { day: 0, time: '00:00' }, close: { day: 0, time: '00:01' } }],
  holidays: [],
};

export const TRADING_SCHEDULES = {
  'crypto-24x7': CONTINUOUS,
  'fx-global': FX_GLOBAL,
  'cme-globex': CME_GLOBEX,
  'test-sunday-minute': TEST_SUNDAY_MINUTE,
} as const satisfies Record<string, TradingSchedule>;

export type ScheduleKey = keyof typeof TRADING_SCHEDULES;

export const SCHEDULE_KEYS = Object.keys(TRADING_SCHEDULES) as [ScheduleKey, ...ScheduleKey[]];

export const scheduleKeySchema = z.enum(SCHEDULE_KEYS);

export function isScheduleKey(value: unknown): value is ScheduleKey {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TRADING_SCHEDULES, value);
}

export function isAssetClass(value: unknown): value is AssetClass {
  return typeof value === 'string' && (ASSET_CLASSES as readonly string[]).includes(value);
}

const WEEKDAY_INDEX: Readonly<Record<string, number>> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function venueFormatter(timezone: string): Intl.DateTimeFormat {
  let cached = formatterCache.get(timezone);
  if (!cached) {
    cached = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatterCache.set(timezone, cached);
  }
  return cached;
}

interface VenueClock {
  weekday: number;
  minutes: number;
  date: string;
}

export function venueClock(at: Date, timezone: string): VenueClock {
  const parts = venueFormatter(timezone).formatToParts(at);
  const get = (type: Intl.DateTimeFormatPartTypes): string => parts.find((p) => p.type === type)?.value ?? '';

  return {
    weekday: WEEKDAY_INDEX[get('weekday')] ?? 0,
    minutes: Number(get('hour')) * 60 + Number(get('minute')),
    date: `${get('year')}-${get('month')}-${get('day')}`,
  };
}

const boundaryMinutes = (b: SessionBoundary): number => {
  const [hh, mm] = b.time.split(':') as [string, string];
  return b.day * 1440 + Number(hh) * 60 + Number(mm);
};

export function isScheduleOpen(schedule: TradingSchedule, at: Date = new Date()): boolean {
  if (schedule.kind === 'continuous') return true;

  const clock = venueClock(at, schedule.timezone);
  if (schedule.holidays.includes(clock.date)) return false;

  const now = clock.weekday * 1440 + clock.minutes;

  return schedule.windows.some((w) => {
    const open = boundaryMinutes(w.open);
    const close = boundaryMinutes(w.close);
    return open <= close ? now >= open && now < close : now >= open || now < close;
  });
}

const WEEK_MINUTES = 7 * 1440;

/** The change found last for each schedule. It stays the next one for every moment from the one it was looked for until it comes. */
const foundLast = new WeakMap<TradingSchedule, { from: number; open: boolean; at: number }>();

export function nextScheduleTransition(schedule: TradingSchedule, from: Date = new Date()): { open: boolean; at: Date } | null {
  if (schedule.kind === 'continuous') return null;

  const known = foundLast.get(schedule);
  if (known && from.getTime() >= known.from && from.getTime() < known.at) return { open: known.open, at: new Date(known.at) };

  const start = isScheduleOpen(schedule, from);
  const limit = WEEK_MINUTES + 2 * 1440;
  const startOfReadMinute = Math.floor(from.getTime() / 60_000) * 60_000;

  for (let step = 1; step <= limit; step++) {
    const at = new Date(startOfReadMinute + step * 60_000);
    if (isScheduleOpen(schedule, at) !== start) {
      foundLast.set(schedule, { from: from.getTime(), open: !start, at: at.getTime() });
      return { open: !start, at };
    }
  }

  return null;
}

const planeSchema = z.enum(PLANES);

export const instrumentSchema = z
  .object({
    id: instrumentIdSchema,
    symbol: z.string().regex(/^[A-Z0-9]{2,16}\/[A-Z0-9]{2,16}$/, 'symbols are BASE/QUOTE in upper case'),
    assetClass: assetClassSchema,
    base: z.string().min(2).max(16),
    quote: z.string().min(2).max(16),
    kind: instrumentKindSchema,
    displayName: z.string().min(1).max(64),
    quoteConvention: quoteConventionSchema,
    tickSize: positiveDecimal,
    lotSize: positiveDecimal,
    minQty: positiveDecimal,
    maxQty: positiveDecimal.nullable(),
    minNotional: positiveDecimal,
    makerBps: z.number().int().min(0).max(9_999),
    takerBps: z.number().int().min(0).max(9_999),
    schedule: scheduleKeySchema,
    planes: z.array(planeSchema).min(1),
    status: instrumentStatusSchema,
  })
  .superRefine((i, ctx) => {
    if (i.base === i.quote) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['quote'], message: 'an instrument cannot price itself against itself' });
    }
    if (i.symbol !== `${i.base}/${i.quote}`) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['symbol'], message: `symbol must be ${i.base}/${i.quote}` });
    }
    if (i.quoteConvention.priceAsset !== i.quote) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quoteConvention', 'priceAsset'],
        message: 'a price is denominated in the quote asset',
      });
    }
    if (i.assetClass === 'crypto' && i.quoteConvention.pipSize !== null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['quoteConvention', 'pipSize'], message: 'crypto has no pip convention' });
    }
    if (i.assetClass !== 'crypto' && i.quoteConvention.pipSize === null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['quoteConvention', 'pipSize'],
        message: `${i.assetClass} instruments quote in pips`,
      });
    }
    if (i.assetClass === 'crypto' && i.schedule !== 'crypto-24x7') {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['schedule'], message: 'crypto markets are continuous' });
    }
    if (i.assetClass !== 'crypto' && i.schedule === 'crypto-24x7') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['schedule'],
        message: `${i.assetClass} does not trade 24/7 — give it a session schedule`,
      });
    }
    if (i.maxQty !== null && scaledQty(i.maxQty) < scaledQty(i.minQty)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['maxQty'], message: 'maxQty must be at least minQty' });
    }
  });
export type Instrument = z.infer<typeof instrumentSchema>;

export function isInstrumentOpen(instrument: Instrument, at: Date = new Date()): boolean {
  if (instrument.status !== 'active') return false;
  return isScheduleOpen(TRADING_SCHEDULES[instrument.schedule], at);
}

export function instrumentsForPlane(catalogue: readonly Instrument[], plane: Plane): Instrument[] {
  return catalogue.filter((i) => i.planes.includes(plane));
}

export function instrumentsByClass(catalogue: readonly Instrument[], assetClass: AssetClass): Instrument[] {
  return catalogue.filter((i) => i.assetClass === assetClass);
}

const id = (v: string): InstrumentId => instrumentIdSchema.parse(v);

const crypto = (base: string, quote: string, displayName: string, tickSize: string, lotSize: string, minNotional: string): Instrument => ({
  id: id(`${base}-${quote}`),
  symbol: `${base}/${quote}`,
  assetClass: 'crypto',
  base,
  quote,
  kind: 'spot',
  displayName,
  quoteConvention: { priceAsset: quote, unit: 'unit', unitSize: '1', pipSize: null },
  tickSize,
  lotSize,
  minQty: lotSize,
  maxQty: null,
  minNotional,
  makerBps: 10,
  takerBps: 20,
  schedule: 'crypto-24x7',
  planes: ['fiat', 'protocol'],
  status: 'active',
});

const commodity = (
  base: string,
  displayName: string,
  unit: InstrumentUnit,
  tickSize: string,
  lotSize: string,
  pipSize: string,
  minNotional: string,
): Instrument => ({
  id: id(`${base}-USD`),
  symbol: `${base}/USD`,
  assetClass: 'commodity',
  base,
  quote: 'USD',
  kind: 'spot',
  displayName,
  quoteConvention: { priceAsset: 'USD', unit, unitSize: '1', pipSize },
  tickSize,
  lotSize,
  minQty: lotSize,
  maxQty: null,
  minNotional,
  makerBps: 15,
  takerBps: 25,
  schedule: 'cme-globex',
  planes: ['fiat'],
  status: 'active',
});

const forex = (base: string, quote: string, displayName: string, tickSize: string, pipSize: string): Instrument => ({
  id: id(`${base}-${quote}`),
  symbol: `${base}/${quote}`,
  assetClass: 'forex',
  base,
  quote,
  kind: 'spot',
  displayName,
  quoteConvention: { priceAsset: quote, unit: 'unit', unitSize: '1', pipSize },
  tickSize,
  lotSize: '1000',
  minQty: '1000',
  maxQty: null,
  minNotional: '1000',
  makerBps: 5,
  takerBps: 10,
  schedule: 'fx-global',
  planes: ['fiat'],
  status: 'active',
});

export const INSTRUMENTS: readonly Instrument[] = [
  crypto('BTC', 'USDT', 'Bitcoin', '0.01', '0.00001', '5'),
  crypto('ETH', 'USDT', 'Ether', '0.01', '0.0001', '5'),
  crypto('BTC', 'USDC', 'Bitcoin', '0.01', '0.00001', '5'),
  crypto('ETH', 'USDC', 'Ether', '0.01', '0.0001', '5'),
  crypto('IFC', 'USDT', 'INTAFACED Coin', '0.0001', '0.01', '5'),

  commodity('XAU', 'Gold', 'troy_ounce', '0.01', '0.01', '0.01', '10'),
  commodity('XAG', 'Silver', 'troy_ounce', '0.001', '0.1', '0.01', '10'),
  commodity('WTI', 'Crude Oil (WTI)', 'barrel', '0.01', '1', '0.01', '10'),
  commodity('BRENT', 'Crude Oil (Brent)', 'barrel', '0.01', '1', '0.01', '10'),
  commodity('NATGAS', 'Natural Gas', 'mmbtu', '0.001', '10', '0.001', '10'),

  forex('EUR', 'USD', 'Euro', '0.00001', '0.0001'),
  forex('GBP', 'USD', 'Pound Sterling', '0.00001', '0.0001'),
  forex('USD', 'JPY', 'US Dollar', '0.001', '0.01'),
  forex('AUD', 'USD', 'Australian Dollar', '0.00001', '0.0001'),
  forex('USD', 'CHF', 'US Dollar', '0.00001', '0.0001'),
  forex('USD', 'CAD', 'US Dollar', '0.00001', '0.0001'),
];

export const CATALOGUE_ASSETS: readonly string[] = [...new Set(INSTRUMENTS.flatMap((i) => [i.base, i.quote]))].sort();

export function instrumentById(id: string): Instrument | undefined {
  return INSTRUMENTS.find((i) => i.id === id);
}

export function instrumentBySymbol(symbol: string): Instrument | undefined {
  return INSTRUMENTS.find((i) => i.symbol === symbol.toUpperCase());
}
