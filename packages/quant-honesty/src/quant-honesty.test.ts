import { describe, expect, it } from 'vitest';
import { assessBacktestSurface, assessSimulatedNotLive, type BacktestSurfaceCandidate } from './quant-honesty.js';

function honestCandidate(overrides: Partial<BacktestSurfaceCandidate> = {}): BacktestSurfaceCandidate {
  return {
    runId: 'run-2026-08-12-001',
    strategyId: 'strategy-mean-reversion-v4',
    strategyVariantCount: 37,
    outOfSampleVerdict: {
      status: 'passed',
      evaluatedFrom: '2026-04-01T00:00:00.000Z',
      evaluatedTo: '2026-06-30T23:59:59.999Z',
      sampleCount: 2_184,
    },
    costModel: {
      fees: {
        kind: 'venue-schedule',
        source: 'connect:venue-a:fee-schedule:v7',
      },
      slippage: {
        kind: 'order-book-replay',
        source: 'connect:data-lake:venue-a:depth:v3',
      },
      latency: {
        kind: 'measured-distribution',
        source: 'connect:venue-a:round-trip:2026-q2',
      },
    },
    ...overrides,
  };
}

describe('assessBacktestSurface — D26-P1-X6', () => {
  it.each([
    ['fees', 'missing_fee_model'],
    ['slippage', 'missing_slippage_model'],
    ['latency', 'missing_latency_model'],
  ] as const)('refuses when the %s model is absent', (component, expectedCode) => {
    const candidate = honestCandidate();
    const result = assessBacktestSurface({
      ...candidate,
      costModel: { ...candidate.costModel, [component]: null },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.code).toBe(expectedCode);
  });

  it.each([undefined, 0, -1, 2.5])('refuses invalid strategy variant count %s', (strategyVariantCount) => {
    const result = assessBacktestSurface(honestCandidate({ strategyVariantCount }));

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.refusal.code).toBe('invalid_strategy_count');
  });

  it('drops extra enumerable fields from the out-of-sample surface', () => {
    const verdict = {
      status: 'passed' as const,
      evaluatedFrom: '2026-04-01T00:00:00.000Z',
      evaluatedTo: '2026-06-30T23:59:59.999Z',
      sampleCount: 2_184,
      return: '999',
      price: '1',
      live: true,
    };
    const result = assessBacktestSurface(honestCandidate({ outOfSampleVerdict: verdict }));

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.surface.outOfSample).toEqual({
      status: verdict.status,
      evaluatedFrom: verdict.evaluatedFrom,
      evaluatedTo: verdict.evaluatedTo,
      sampleCount: verdict.sampleCount,
      label: `Out-of-sample: ${verdict.status}`,
    });
    expect(result.surface.outOfSample).not.toHaveProperty('return');
    expect(result.surface.outOfSample).not.toHaveProperty('price');
    expect(result.surface.outOfSample).not.toHaveProperty('live');

    const clean = assessBacktestSurface(honestCandidate());
    expect(clean.ok).toBe(true);
  });
});

describe('assessSimulatedNotLive — paper/backtest/shadow never live', () => {
  it('refuses live fill, live trading, and live order in any case with surrounding spaces', () => {
    expect(assessSimulatedNotLive({ environment: 'paper', presentedAs: 'live fill' })).toMatchObject({
      ok: false,
      refusal: { code: 'simulated_as_live' },
    });
    expect(assessSimulatedNotLive({ environment: 'backtest', presentedAs: 'live trading' })).toMatchObject({
      ok: false,
      refusal: { code: 'simulated_as_live' },
    });
    expect(assessSimulatedNotLive({ environment: 'shadow', presentedAs: 'live order' })).toMatchObject({
      ok: false,
      refusal: { code: 'simulated_as_live' },
    });
    expect(assessSimulatedNotLive({ environment: 'paper', presentedAs: '  LIVE FILL  ' })).toMatchObject({
      ok: false,
      refusal: { code: 'simulated_as_live' },
    });
    expect(assessSimulatedNotLive({ environment: 'backtest', presentedAs: '  Live Trading  ' })).toMatchObject({
      ok: false,
      refusal: { code: 'simulated_as_live' },
    });
    expect(assessSimulatedNotLive({ environment: 'shadow', presentedAs: '  LiVe OrDeR  ' })).toMatchObject({
      ok: false,
      refusal: { code: 'simulated_as_live' },
    });
  });

  it('keeps a presented label that does not claim the result is live', () => {
    expect(assessSimulatedNotLive({ environment: 'paper', presentedAs: 'not live' })).toEqual({
      ok: true,
      stamp: {
        environment: 'paper',
        kind: 'paper',
        claimLabel: 'Paper — not live performance',
        live: false,
        simulated: true,
      },
    });
    expect(assessSimulatedNotLive({ environment: 'backtest', presentedAs: 'not live' })).toEqual({
      ok: true,
      stamp: {
        environment: 'backtest',
        kind: 'simulated',
        claimLabel: 'Historical simulation — not a forecast',
        live: false,
        simulated: true,
      },
    });
    expect(assessSimulatedNotLive({ environment: 'shadow', presentedAs: 'not live' })).toEqual({
      ok: true,
      stamp: {
        environment: 'shadow',
        kind: 'simulated',
        claimLabel: 'Shadow — not live performance',
        live: false,
        simulated: true,
      },
    });
    expect(assessSimulatedNotLive({ environment: 'paper', presentedAs: 'Paper — not live performance' }).ok).toBe(true);
    expect(assessSimulatedNotLive({ environment: 'shadow', presentedAs: 'Shadow — not live performance' }).ok).toBe(true);
    expect(assessSimulatedNotLive({ environment: 'backtest', presentedAs: 'delivery' }).ok).toBe(true);
    expect(assessSimulatedNotLive({ environment: 'paper', presentedAs: 'lively' }).ok).toBe(true);
    expect(assessSimulatedNotLive({ environment: 'shadow', presentedAs: 'olives' }).ok).toBe(true);
  });
});
