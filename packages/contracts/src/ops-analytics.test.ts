import { describe, expect, it } from 'vitest';
import {
  aggregateSourceLags,
  ANALYTICS_METRICS_V0,
  analyticsAmountString,
  assertMetricPoint,
  lagFreshness,
  listNonMoneyMetricIds,
  mayLabelLive,
  metricById,
  hasLedgerSourceMetrics,
  hasTradeSourceMetrics,
  hasIdentitySourceMetrics,
  ledgerSourceShare,
  pageMetricIds,
  pageMoneyMetricIds,
} from './ops-analytics.js';

describe('analytics Slice A — sources + lag fail-closed', () => {
  it('refuses live label when lag unknown or stale', () => {
    expect(lagFreshness(null)).toBe('unknown');
    expect(mayLabelLive(null)).toBe(false);
    expect(mayLabelLive(undefined)).toBe(false);
    expect(lagFreshness(10)).toBe('live');
    expect(mayLabelLive(10)).toBe(true);
    expect(lagFreshness(45)).toBe('delayed');
    expect(mayLabelLive(45)).toBe(false);
    expect(lagFreshness(120)).toBe('stale');
    expect(mayLabelLive(120)).toBe(false);
  });

  it('L3 aggregateSourceLags: all live required for overall live', () => {
    const live = aggregateSourceLags([
      { source: 'ledger', lagSeconds: 5 },
      { source: 'trade', lagSeconds: 8 },
      { source: 'identity', lagSeconds: 2 },
    ]);
    expect(live.overall).toBe('live');
    expect(live.mayLabelLive).toBe(true);
    expect(live.worstLagSeconds).toBe(8);

    const oneUnknown = aggregateSourceLags([
      { source: 'ledger', lagSeconds: 5 },
      { source: 'trade', lagSeconds: null },
    ]);
    expect(oneUnknown.overall).toBe('unknown');
    expect(oneUnknown.mayLabelLive).toBe(false);

    const stale = aggregateSourceLags([
      { source: 'ledger', lagSeconds: 5 },
      { source: 'trade', lagSeconds: 200 },
      { source: 'identity', lagSeconds: 5 },
    ]);
    expect(stale.overall).toBe('stale');
    expect(stale.mayLabelLive).toBe(false);
  });
});

describe('analytics metric catalogue v0', () => {
  it('ships at least one money metric that refuses JS number', () => {
    expect(ANALYTICS_METRICS_V0.some((m) => m.money)).toBe(true);
    const vol = metricById('ledger.volume.notional')!;
    expect(assertMetricPoint(vol.id, 12.5)).toEqual({
      ok: false,
      reason: 'money metrics refuse JS number — use decimal string',
    });
    expect(assertMetricPoint(vol.id, '12.50')).toEqual({ ok: true });
    expect(analyticsAmountString.safeParse(12.5).success).toBe(false);
    expect(analyticsAmountString.safeParse(12.5).error?.issues[0]?.message).toMatch(/JS number refused/);
    expect(analyticsAmountString.safeParse('12.50').success).toBe(true);
    expect(analyticsAmountString.safeParse(-1).success).toBe(false);
  });

  it('accepts integer counts', () => {
    expect(assertMetricPoint('trade.fills.count', 3)).toEqual({ ok: true });
    expect(assertMetricPoint('trade.fills.count', -1).ok).toBe(false);
  });

  it('L3 listNonMoneyMetricIds excludes money notional', () => {
    const ids = listNonMoneyMetricIds();
    expect(ids.length).toBeGreaterThan(0);
    expect(ids).toContain('trade.fills.count');
    expect(ids).not.toContain('ledger.volume.notional');
  });
});

describe('L3 wave28 source presence + ledger share', () => {
  it('hasLedger/Trade/Identity + ledgerSourceShare', () => {
    expect(typeof hasLedgerSourceMetrics()).toBe('boolean');
    expect(typeof hasTradeSourceMetrics()).toBe('boolean');
    expect(typeof hasIdentitySourceMetrics()).toBe('boolean');
    const r = ledgerSourceShare();
    expect(r).not.toBeNull();
    expect(r).toMatch(/^\d+\.\d{4}$/);
  });
});

describe('L3 metric catalog paging limit unset refuse', () => {
  it('pageMetricIds / pageMoneyMetricIds refuse omit / NaN — never invent all.length', () => {
    expect(() => pageMetricIds({} as { limit: number })).toThrow(/limit is unset.*never invent all\.length/);
    expect(() => pageMetricIds({ offset: 0 } as { offset: number; limit: number })).toThrow(/never invent all\.length/);
    expect(() => pageMetricIds({ limit: Number.NaN })).toThrow(/limit is unset/);
    expect(() => pageMoneyMetricIds({} as { limit: number })).toThrow(/never invent all\.length/);
    expect(() => pageMoneyMetricIds({ limit: Number.NaN })).toThrow(/limit is unset/);
    expect(pageMetricIds({ limit: 0 })).toEqual([]);
    expect(pageMetricIds({ offset: 0, limit: 1 })).toHaveLength(1);
  });
});
