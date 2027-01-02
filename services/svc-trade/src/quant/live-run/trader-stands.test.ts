import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { signalStartOf } from './signal-start.js';
import { shownTerms } from './signal-runs.testkit.js';
import { runOfTerms } from './trader-stands.js';

// Catches: terms that only the question to svc-follow turns away, so any other way in would trade on them.
describe('a copy trades with its own money only, whoever starts it', () => {
  const most = { maxOrder: parseAmount('5000') };
  const start = {
    ...runOfTerms(shownTerms({ stop: '0.5' }), most),
    name: 'TEST trader',
    source: 'trader',
    followId: '3f0c1c55-7c7e-4b0f-9a55-1d4a3c6b7e21',
  };

  it('takes terms at the very edge', () => {
    expect(signalStartOf(start)).toMatchObject({ name: 'TEST trader', limits: { maxLeverage: parseAmount('1') } });
  });
  it.each([
    ['a stop beyond half', { stop: '0.51' }],
    ['borrowed money', { mostLeverage: '1.01' }],
    ['more in one market than it has', { mostPerMarket: '2' }],
  ])('makes no run of %s', (_what, over) => {
    expect(() => runOfTerms(shownTerms(over), most)).toThrow('borrowed money');
  });
  it.each([
    ['signal.stopPercent', { stopPercent: '50.1' }],
    ['signal.perMarket', { perMarket: '1.01' }],
    ['signal.limits.maxLeverage', { limits: { ...start.limits, maxLeverage: '2' } }],
  ])('starts nothing with too much in %s', (field, over) => {
    expect(signalStartOf({ ...start, ...over })).toMatchObject({ field });
  });
});
