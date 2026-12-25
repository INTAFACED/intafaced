import { expect, it } from 'vitest';
import type { ReplayFutureOutcome, ReplayRunResult } from '../../plug/replay';
import { receiptView } from './receipt';

// Catches: the badge passing a wrong row or column just because the net difference matches.
it('requires all displayed operands and both ending balances to reconcile', () => {
  const startEquity = '10814965.60';
  function outcome(endEquity: string, change: string, pricePnl: string, feesTotal: string): ReplayFutureOutcome {
    return {
      label: '',
      refused: null,
      startEquity,
      endEquity,
      change,
      breakdown: { pricePnl, feesTotal, fundingTotal: '0', liquidationPnl: '0' },
      endPositions: [],
      events: [],
      frames: [],
    };
  }
  const line = (key: string, cents: string, amount: string) => ({ key, label: key, detail: '', amount, cents });
  const result: ReplayRunResult = {
    scenarioId: 'amounts',
    startMs: 0,
    endMs: 600000,
    startEquity,
    revealedCandles: [],
    stepMarks: [],
    baseline: outcome('10811672.806', '-3292.794', '-3292.794', '0'),
    changed: outcome('10810887.7098', '-4077.8902', '-28.4951', '-4049.3951'),
    difference: '-785.0962',
    differenceCents: '-785.10',
    identical: false,
    actualEvents: [],
    gaps: [],
    receipt: [line('price', '3264.29', '3264.2989'), line('fees', '-4049.40', '-4049.3951'), line('rounding', '0.01', '0')],
  };
  const receipt = receiptView(result);
  expect(receipt.verified).toBe(true);
  expect(receipt.rows.map((r) => [r.a, r.b])).toEqual([
    ['-3292.79', '-28.5'],
    ['0', '-4049.4'],
    ['0', '0.01'],
  ]);
  expect(
    receiptView({ ...result, receipt: [line('price', '3264.30', '3264.2989'), line('fees', '-4049.40', '-4049.3951')] }).verified,
  ).toBe(false);
  expect(receiptView({ ...result, changed: { ...result.changed, endEquity: '10810887.73' } }).verified).toBe(false);
});
