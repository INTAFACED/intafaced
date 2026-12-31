import { expect, it, vi } from 'vitest';
import type { VenueFill, VenueFundingPayment } from '../../features/trade/venue-api';
import type { Answer, Get } from './store';
import { trades, untold } from './trades';
import { walked } from './trades-of';

function source<T>(value: T) {
  const state = { value, read: (): T => state.value, watch: () => () => {} };
  return state;
}
const row = source<{ owner: string; fills: Answer<VenueFill[]>; funding: Answer<VenueFundingPayment[]> }>({
  owner: 'first',
  fills: { missing: 'loading' },
  funding: { missing: 'loading' },
});
vi.mock('./account', () => ({
  whose: (get: Get) => get(row).owner,
  readFills: (get: Get) => get(row).fills,
  funding: (get: Get) => get(row).funding,
}));
vi.mock('./trades-of', async (load) => {
  const actual = await load<typeof import('./trades-of')>();
  return { ...actual, walked: vi.fn(actual.walked) };
});

const entry: VenueFill = {
  fillId: 'in',
  venueClientOrderId: 'in',
  symbol: 'BTC-PERP',
  side: 'buy',
  amount: '1',
  price: '100',
  positionBefore: '0',
  venueFee: '0.01',
  builderFee: '0',
  feeAsset: 'USDC',
  realisedPnl: null,
  role: 'taker',
  filledAt: '2026-12-01T10:30:00Z',
};
const exit: VenueFill = {
  ...entry,
  fillId: 'out',
  side: 'sell',
  price: '101',
  realisedPnl: '1',
  positionBefore: '1',
  filledAt: '2026-12-01T11:30:00Z',
};
const payment: VenueFundingPayment = {
  paymentId: 'paid',
  symbol: entry.symbol,
  asset: 'USDC',
  side: 'long',
  size: '1',
  markPrice: null,
  rate: '0.0001',
  amount: '-0.1',
  periodAt: '2026-12-01T11:00:00Z',
};

// Catches: one list keeping old funding or another account's result while the other advances. The pure calculation never sees account turns.
it('shares one walk, advances the reading and forgets both lists at an account turn', () => {
  const fills = { value: [exit, entry], at: 5 };
  row.value = { ...row.value, fills };
  expect([trades.read(), untold.read()]).toEqual([{ is: 'loading' }, { is: 'loading' }]);
  row.value = { ...row.value, funding: { value: [], at: 3 } };
  expect(trades.read()).toMatchObject({ is: 'known', value: [{ result: '0.98' }], at: 3 });
  expect(untold.read()).toMatchObject({ is: 'known', value: [] });
  row.value = { ...row.value, fills: { ...fills, at: 6 } };
  trades.read();
  expect(walked).toHaveBeenCalledTimes(1);
  row.value = { ...row.value, funding: { value: [payment], at: 7 } };
  expect(untold.read()).toMatchObject({ value: [] });
  expect(trades.read()).toMatchObject({ is: 'known', value: [{ result: '0.88' }], at: 6 });
  expect(walked).toHaveBeenCalledTimes(2);
  row.value = { ...row.value, funding: { missing: 'loading' } };
  expect(trades.read()).toMatchObject({ is: 'old', value: [{ result: '0.88' }] });
  row.value = { ...row.value, owner: 'copy' };
  expect(trades.read()).toEqual({ is: 'loading' });
  row.value = { ...row.value, fills: { value: [exit], at: 8 }, funding: { value: [], at: 7 } };
  expect(trades.read()).toMatchObject({ value: [] });
  expect(untold.read()).toMatchObject({ value: [{ market: entry.symbol }] });
  row.value = { ...row.value, funding: { missing: 'loading' } };
  expect(untold.read().is).toBe('old');
  row.value = { ...row.value, owner: 'second' };
  expect([trades.read(), untold.read()]).toEqual([{ is: 'loading' }, { is: 'loading' }]);
});
