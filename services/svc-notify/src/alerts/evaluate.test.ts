import { describe, expect, it } from 'vitest';
import { compareDecimalStrings, isValidPositivePrice } from './decimal.js';
import { evaluatePriceAlert } from './evaluate.js';
import { type PriceAlert } from './types.js';
const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');

const base: PriceAlert = {
  id: '00000000-0000-4000-8000-000000000001',
  userId: 'user-1',
  marketId: 'BTC-USD',
  kind: 'price',
  direction: 'above',
  targetPrice: '100.5',
  status: 'active',
  firedAt: null,
  createdAt: new Date('2026-08-09T00:00:00Z'),
  condition: 'greater_than',
  name: null,
  message: null,
  expiresAt: null,
  lastSide: null,
  extras: [],
  updatedAt: new Date('2026-10-17T08:00:00Z'),
  frequency: 'once',
  fireCount: 0,
  stopReason: null,
  burstStartedAt: null,
  burstCount: 0,
  lastFiredAt: null,
  source: 'mark',
  channels: null,
  webhookUrl: null,
};

describe('decimal string compare — no JS number', () => {
  it('orders magnitudes without floating point', () => {
    expect(compareDecimalStrings('99.9', '100')).toBe(-1);
    expect(compareDecimalStrings('100.0', '100')).toBe(0);
    expect(compareDecimalStrings('100.01', '100')).toBe(1);
    expect(compareDecimalStrings('1000', '999')).toBe(1);
    expect(compareDecimalStrings('0.001', '0.01')).toBe(-1);
  });

  it('rejects non-prices as targets', () => {
    expect(isValidPositivePrice('0')).toBe(false);
    expect(isValidPositivePrice('-1')).toBe(false);
    expect(isValidPositivePrice('1e3')).toBe(false);
    expect(isValidPositivePrice('100.5')).toBe(true);
  });
});

describe('evaluatePriceAlert — dark refuse + cross fire', () => {
  it('refuses a dark mark and never fires', () => {
    const out = evaluatePriceAlert(base, { kind: 'unavailable', reason: 'dark' });
    expect(out).toEqual({
      kind: 'refuse',
      code: 'alert.price_unavailable',
      detail: 'dark',
    });
  });

  it('fires below-target when mark drops to or under', () => {
    const below: PriceAlert = { ...base, direction: 'below', targetPrice: '50' };
    expect(evaluatePriceAlert(below, { kind: 'ok', price: '50', at: new Date(TEST_NOW_MS) }).kind).toBe('fire');
    expect(evaluatePriceAlert(below, { kind: 'ok', price: '49.9', at: new Date(TEST_NOW_MS) }).kind).toBe('fire');
    expect(evaluatePriceAlert(below, { kind: 'ok', price: '50.1', at: new Date(TEST_NOW_MS) }).kind).toBe('hold');
  });

  it('refuses inactive / already-fired / cancelled rather than re-firing', () => {
    for (const status of ['fired', 'cancelled'] as const) {
      const out = evaluatePriceAlert({ ...base, status }, { kind: 'ok', price: '999', at: new Date(TEST_NOW_MS) });
      expect(out).toMatchObject({ kind: 'refuse', code: 'alert.not_active' });
    }
  });

  it('refuses a garbage mark string instead of inventing a fire', () => {
    const out = evaluatePriceAlert(base, { kind: 'ok', price: 'n/a', at: new Date(TEST_NOW_MS) });
    expect(out.kind).toBe('refuse');
    if (out.kind === 'refuse') expect(out.code).toBe('alert.price_unavailable');
  });
});
