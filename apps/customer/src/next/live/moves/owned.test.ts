/** What the lists say about the stop of a coin that was reached and didn't sell: somebody counts on it, so it may not fall silent. */
import { expect, it } from 'vitest';
import { dec, type Scaled } from '../../../data/decimal';
import type { StopRow } from './coin-stops';
import { endsOf } from './owned';

const parse = (text: string): Scaled => dec(text) ?? 0n;
const SET = '2025-01-01T10:00:00.000Z';
const row = (more: Partial<StopRow> = {}): StopRow => ({
  id: 'old',
  kind: 'stop_market',
  symbol: 'SOL-USDC',
  side: 'sell',
  quantity: '2',
  status: 'failed',
  triggerPrice: '60',
  failure: null,
  cancelReason: null,
  createdAt: SET,
  ...more,
});
const ends = (stops: StopRow[], size = '2', boughtAt: number | null = null) =>
  endsOf(parse(size), { stops, lot: '0.01', least: '10', bps: null, cost: null }, [], null, boughtAt);

it('a stop that was set long ago and doesn’t sell now is told, for as long as nothing replaces it', () => {
  expect(ends([row()]).failed?.stop).toBe('60');
  expect(ends([row()], '2', Date.parse(SET) - 1).failed?.stop).toBe('60');
  const newer = row({ id: 'new', status: 'armed', triggerPrice: '55', createdAt: '2026-12-24T10:00:00.000Z' });
  expect(ends([row(), newer])).toMatchObject({ stop: { trigger: '55' }, target: null });
  expect(ends([row(), newer])).not.toHaveProperty('failed');
});

it('it says nothing about coins that were bought after it, or about a rest too small to sell', () => {
  expect(ends([row()], '2', Date.parse(SET) + 1)).not.toHaveProperty('failed');
  expect(ends([row()], '0.006')).not.toHaveProperty('failed');
  expect(ends([row()], '0.1')).not.toHaveProperty('failed');
});
