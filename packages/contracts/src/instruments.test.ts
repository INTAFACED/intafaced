import { describe, expect, it } from 'vitest';
import { checkAccess } from '@intafaced/config';
import {
  ASSET_CLASSES,
  CATALOGUE_ASSETS,
  CME_GLOBEX,
  FX_GLOBAL,
  INSTRUMENTS,
  instrumentBySymbol,
  instrumentSchema,
  instrumentsByClass,
  instrumentsForPlane,
  isAssetClass,
  isInstrumentOpen,
  isScheduleKey,
  isScheduleOpen,
  nextScheduleTransition,
  SCHEDULE_KEYS,
  scheduleKeySchema,
  TRADING_SCHEDULES,
  venueClock,
} from './instruments.js';

describe('enum authority (D-S-05 / D26-P1-T9)', () => {
  it('derives scheduleKeySchema from TRADING_SCHEDULES — no handwritten mirror list', () => {
    expect([...SCHEDULE_KEYS].sort()).toEqual(Object.keys(TRADING_SCHEDULES).sort());
    expect([...scheduleKeySchema.options].sort()).toEqual(Object.keys(TRADING_SCHEDULES).sort());
  });

  it('refuses an unknown schedule key rather than defaulting to continuous', () => {
    expect(isScheduleKey('lse-equities')).toBe(false);
    expect(isScheduleKey('crypto-24x7')).toBe(true);
    expect(scheduleKeySchema.safeParse('lse-equities').success).toBe(false);
  });

  it('refuses an unknown asset_class, naming the permitted set as the sole authority', () => {
    expect(isAssetClass('equity')).toBe(false);
    expect(isAssetClass('crypto')).toBe(true);
    expect([...ASSET_CLASSES]).toEqual(['crypto', 'commodity', 'forex']);
  });

  it('keeps every crypto spot listing continuous (additive bar — spot suite unchanged)', () => {
    for (const i of instrumentsByClass(INSTRUMENTS, 'crypto')) {
      expect(i.schedule).toBe('crypto-24x7');
      expect(isInstrumentOpen(i, new Date('2026-01-10T12:00:00Z'))).toBe(true);
      expect(isInstrumentOpen(i, new Date('2026-01-14T12:00:00Z'))).toBe(true);
    }
  });
});

describe('the catalogue', () => {
  it('every listing satisfies the published schema', () => {
    for (const instrument of INSTRUMENTS) {
      const result = instrumentSchema.safeParse(instrument);
      expect(result.success, `${instrument.symbol}: ${result.success ? '' : JSON.stringify(result.error.issues)}`).toBe(true);
    }
  });

  it('has no duplicate symbols', () => {
    const symbols = INSTRUMENTS.map((i) => i.symbol);
    expect(new Set(symbols).size).toBe(symbols.length);
  });

  it('prices JPY crosses in 0.01 pips and every other major in 0.0001', () => {
    expect(instrumentBySymbol('USD/JPY')?.quoteConvention.pipSize).toBe('0.01');
    expect(instrumentBySymbol('EUR/USD')?.quoteConvention.pipSize).toBe('0.0001');
  });

  it('carries the physical unit on every commodity', () => {
    expect(instrumentBySymbol('XAU/USD')?.quoteConvention.unit).toBe('troy_ounce');
    expect(instrumentBySymbol('WTI/USD')?.quoteConvention.unit).toBe('barrel');
    expect(instrumentBySymbol('NATGAS/USD')?.quoteConvention.unit).toBe('mmbtu');
  });

  it('names every asset the ledger must carry', () => {
    expect(CATALOGUE_ASSETS).toEqual([
      'AUD',
      'BRENT',
      'BTC',
      'CAD',
      'CHF',
      'ETH',
      'EUR',
      'GBP',
      'IFC',
      'JPY',
      'NATGAS',
      'USD',
      'USDC',
      'USDT',
      'WTI',
      'XAG',
      'XAU',
    ]);
  });

  it('refuses a listing that prices itself against itself', () => {
    const base = INSTRUMENTS[0]!;
    expect(instrumentSchema.safeParse({ ...base, quote: base.base, symbol: `${base.base}/${base.base}` }).success).toBe(false);
  });

  it('refuses a commodity marked as trading 24/7', () => {
    const gold = instrumentBySymbol('XAU/USD')!;
    const result = instrumentSchema.safeParse({ ...gold, schedule: 'crypto-24x7' });
    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toMatch(/does not trade 24\/7/);
  });

  it('refuses an FX pair with no pip convention', () => {
    const eur = instrumentBySymbol('EUR/USD')!;
    const result = instrumentSchema.safeParse({ ...eur, quoteConvention: { ...eur.quoteConvention, pipSize: null } });
    expect(result.success).toBe(false);
  });
});

describe('the plane split', () => {
  it('lists every crypto market on both planes', () => {
    for (const i of instrumentsByClass(INSTRUMENTS, 'crypto')) {
      expect(i.planes).toEqual(['fiat', 'protocol']);
    }
  });

  it('keeps commodities and forex on the Fiat Plane only', () => {
    for (const i of [...instrumentsByClass(INSTRUMENTS, 'commodity'), ...instrumentsByClass(INSTRUMENTS, 'forex')]) {
      expect(i.planes).toEqual(['fiat']);
    }
  });

  it('gives the DEX a non-empty catalogue', () => {
    expect(instrumentsForPlane(INSTRUMENTS, 'protocol').length).toBeGreaterThan(0);
  });

  it('lets a wholly unverified caller reach every DEX listing', () => {
    const decision = checkAccess({ module: 'dex', plane: 'protocol', region: 'GB', kycTier: 'none' });
    expect(decision.allowed).toBe(true);
    expect(decision.code).toBe('allowed.permissionless');
    expect(instrumentsForPlane(INSTRUMENTS, 'protocol').length).toBeGreaterThan(0);
  });

  it('gates the same caller out of the CEX listings', () => {
    const decision = checkAccess({ module: 'trade', plane: 'fiat', region: 'GB', kycTier: 'none' });
    expect(decision.allowed).toBe(false);
    expect(decision.code).toBe('denied.kyc_required');
  });

  it('never lists a commodity or forex market on the permissionless plane', () => {
    for (const i of instrumentsForPlane(INSTRUMENTS, 'protocol')) {
      expect(i.assetClass, `${i.symbol} is on the protocol plane`).toBe('crypto');
    }
  });
});

describe('venueClock', () => {
  it('resolves an instant to the venue wall clock, not to UTC', () => {
    expect(venueClock(new Date('2026-01-05T22:30:00Z'), 'America/New_York')).toEqual({
      weekday: 1,
      minutes: 17 * 60 + 30,
      date: '2026-01-05',
    });
  });

  it('tracks daylight saving', () => {
    expect(venueClock(new Date('2026-07-06T22:30:00Z'), 'America/New_York').minutes).toBe(18 * 60 + 30);
  });

  it('reports midnight as minute zero, never as 1440', () => {
    expect(venueClock(new Date('2026-01-06T05:00:00Z'), 'America/New_York').minutes).toBe(0);
  });
});

describe('crypto is continuous', () => {
  it('never transitions', () => {
    expect(nextScheduleTransition(TRADING_SCHEDULES['crypto-24x7'])).toBeNull();
  });
});

describe('the forex week', () => {
  it('is shut on Saturday', () => {
    expect(isScheduleOpen(FX_GLOBAL, new Date('2026-01-10T12:00:00Z'))).toBe(false);
  });

  it('is shut early Sunday and open after the 17:00 New York open', () => {
    expect(isScheduleOpen(FX_GLOBAL, new Date('2026-01-11T21:00:00Z'))).toBe(false);
    expect(isScheduleOpen(FX_GLOBAL, new Date('2026-01-11T22:30:00Z'))).toBe(true);
  });

  it('is open right through the middle of the week', () => {
    expect(isScheduleOpen(FX_GLOBAL, new Date('2026-01-14T03:00:00Z'))).toBe(true);
  });

  it('closes at 17:00 New York on Friday', () => {
    expect(isScheduleOpen(FX_GLOBAL, new Date('2026-01-16T21:30:00Z'))).toBe(true);
    expect(isScheduleOpen(FX_GLOBAL, new Date('2026-01-16T22:30:00Z'))).toBe(false);
  });

  it('shifts with US daylight saving rather than staying pinned to a UTC offset', () => {
    expect(isScheduleOpen(FX_GLOBAL, new Date('2026-07-17T21:30:00Z'))).toBe(false);
    expect(isScheduleOpen(FX_GLOBAL, new Date('2026-07-17T20:30:00Z'))).toBe(true);
  });

  it('honours a holiday, on the VENUE-LOCAL date', () => {
    const withHoliday = { ...FX_GLOBAL, holidays: ['2026-01-14'] } as typeof FX_GLOBAL;

    expect(isScheduleOpen(withHoliday, new Date('2026-01-14T15:00:00Z'))).toBe(false);

    expect(isScheduleOpen(withHoliday, new Date('2026-01-14T03:00:00Z'))).toBe(true);
  });

  it('reports when it next opens', () => {
    const next = nextScheduleTransition(FX_GLOBAL, new Date('2026-01-10T12:00:00Z'));
    expect(next?.open).toBe(true);
    expect(venueClock(next!.at, 'America/New_York')).toMatchObject({ weekday: 0, minutes: 17 * 60 });
  });
});

describe('the CME Globex week', () => {
  it('shuts for the daily settlement break', () => {
    expect(isScheduleOpen(CME_GLOBEX, new Date('2026-01-13T22:30:00Z'))).toBe(false);
    expect(isScheduleOpen(CME_GLOBEX, new Date('2026-01-13T23:30:00Z'))).toBe(true);
  });

  it('is shut all weekend', () => {
    expect(isScheduleOpen(CME_GLOBEX, new Date('2026-01-10T12:00:00Z'))).toBe(false);
    expect(isScheduleOpen(CME_GLOBEX, new Date('2026-01-11T12:00:00Z'))).toBe(false);
  });

  it('is open overnight mid-week', () => {
    expect(isScheduleOpen(CME_GLOBEX, new Date('2026-01-14T06:00:00Z'))).toBe(true);
  });
});

describe('isInstrumentOpen', () => {
  it('is false for gold on a Saturday', () => {
    expect(isInstrumentOpen(instrumentBySymbol('XAU/USD')!, new Date('2026-01-10T12:00:00Z'))).toBe(false);
  });

  it('is false for a halted market even inside its session', () => {
    const halted = { ...instrumentBySymbol('EUR/USD')!, status: 'halted' as const };
    expect(isInstrumentOpen(halted, new Date('2026-01-14T03:00:00Z'))).toBe(false);
  });
});

describe('size comparison is exact', () => {
  function withQty(minQty: string, maxQty: string) {
    const base = INSTRUMENTS.find((i) => i.symbol === 'BTC/USDT');
    expect(base, 'fixture instrument must exist').toBeDefined();
    return { ...base!, minQty, maxQty };
  }

  it('rejects a maxQty below minQty by one unit in the last place', () => {
    const result = instrumentSchema.safeParse(withQty('1.000000000000000001', '1'));
    expect(result.success).toBe(false);
  });

  it('still accepts an equal pair and an ordinary range', () => {
    expect(instrumentSchema.safeParse(withQty('1', '1')).success).toBe(true);
    expect(instrumentSchema.safeParse(withQty('0.00001', '1000')).success).toBe(true);
  });
});

describe('instrument money fields refuse JS numbers', () => {
  const base = INSTRUMENTS.find((i) => i.symbol === 'BTC/USDT');

  function issueOn(path: string, poison: unknown) {
    expect(base, 'fixture instrument must exist').toBeDefined();
    const result = instrumentSchema.safeParse({ ...base!, ...((poison as object) || {}) });
    expect(result.success).toBe(false);
    const messages = result.success ? [] : result.error.issues.filter((i) => i.path.join('.') === path).map((i) => i.message);
    expect(messages.join(' ')).toMatch(/JS number refused/);
  }

  it('rejects a number on tickSize, lotSize, minQty, maxQty, minNotional', () => {
    issueOn('tickSize', { tickSize: 0.01 });
    issueOn('lotSize', { lotSize: 0.00001 });
    issueOn('minQty', { minQty: 1 });
    issueOn('maxQty', { maxQty: 100 });
    issueOn('minNotional', { minNotional: 5 });
  });

  it('rejects a number on quoteConvention unitSize and pipSize', () => {
    expect(base, 'fixture instrument must exist').toBeDefined();
    const unit = instrumentSchema.safeParse({
      ...base!,
      quoteConvention: { ...base!.quoteConvention, unitSize: 1 },
    });
    expect(unit.success).toBe(false);
    expect(JSON.stringify(unit.error?.issues)).toMatch(/JS number refused/);

    const gold = instrumentBySymbol('XAU/USD')!;
    const pip = instrumentSchema.safeParse({
      ...gold,
      quoteConvention: { ...gold.quoteConvention, pipSize: 0.01 },
    });
    expect(pip.success).toBe(false);
    expect(JSON.stringify(pip.error?.issues)).toMatch(/JS number refused/);
  });

  it('still accepts the catalogue strings', () => {
    expect(instrumentSchema.safeParse(base).success).toBe(true);
  });
});

describe('TEST_SUNDAY_MINUTE', () => {
  const schedule = TRADING_SCHEDULES['test-sunday-minute'];
  it('is open only Sunday 00:00 to 00:01 UTC', () => {
    expect(isScheduleOpen(schedule, new Date('2026-11-22T00:00:30.000Z'))).toBe(true);
    expect(isScheduleOpen(schedule, new Date('2026-11-22T00:01:00.000Z'))).toBe(false);
    expect(isScheduleOpen(schedule, new Date('2026-11-21T23:59:59.000Z'))).toBe(false);
    expect(isScheduleOpen(schedule, new Date('2026-11-18T12:00:00.000Z'))).toBe(false);
  });
  it('names the next Sunday 00:00 UTC as its opening', () => {
    const next = nextScheduleTransition(schedule, new Date('2026-11-18T12:00:00.000Z'));
    expect(next?.open).toBe(true);
    expect(next?.at.toISOString().slice(0, 16)).toBe('2026-11-22T00:00');
  });
  it('reports the exact instant it opens, whatever the seconds of the read', () => {
    expect(nextScheduleTransition(schedule, new Date('2026-11-21T23:59:37.123Z'))).toEqual({
      open: true,
      at: new Date('2026-11-22T00:00:00.000Z'),
    });
    expect(nextScheduleTransition(schedule, new Date('2026-11-22T00:00:30.000Z'))).toEqual({
      open: false,
      at: new Date('2026-11-22T00:01:00.000Z'),
    });
  });
});
