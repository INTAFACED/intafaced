import { expect, it, vi } from 'vitest';
import type { ApiClient } from '../../shared/api';
import { createTradeApi, type Draft, type Preview } from './trade-api';

const ORDER: Draft = {
  symbol: 'BTC/USDT',
  side: 'buy',
  type: 'market',
  amount: '0.001',
  timeInForce: 'GTC',
  postOnly: false,
  clientOrderId: 'desk:TEST-1',
};
const REVIEWED: Preview = {
  symbol: 'BTC/USDT',
  side: 'buy',
  type: 'market',
  amount: '0.001',
  price: null,
  timeInForce: 'GTC',
  protectionPrice: '61000',
  holdAsset: 'USDT',
  holdAmount: '61',
  estimatedFee: '0.061',
  feeAsset: 'USDT',
  feeBps: 10,
  feeRole: 'taker',
  orderable: true,
  refusals: [],
};
const PLACED = { symbol: 'BTC/USDT', clientOrderId: 'desk:TEST-1', status: 'closed', recoveryRequired: false };

/** Confirms the reviewed order, while the exchange now says `now` and would answer the order with `answer`. */
async function confirm(now: object = REVIEWED, answer: object = PLACED) {
  const rest = vi.fn(async (path: string, _schema: unknown, _init: { method: string; body: unknown }) => ({
    ok: true,
    data: path === '/orders/preview' ? now : answer,
  }));
  const result = await createTradeApi({ rest: rest as ApiClient['rest'] } as ApiClient).place(ORDER, REVIEWED);
  return { result, sent: rest.mock.calls.filter(([path]) => path !== '/orders/preview').map(([path, , init]) => [path, init]) };
}

it('an order whose numbers are still the ones the person saw is sent once', async () => {
  const { result, sent } = await confirm();
  expect(result).toEqual({ ok: true, data: PLACED });
  expect(sent).toEqual([['/orders', { method: 'POST', body: ORDER }]]);
});

// Catches: an order sent at a fee, hold or price protection the person never saw, because the numbers moved between the review and Confirm.
it.each([{ estimatedFee: '0.122' }, { holdAmount: '62' }, { protectionPrice: '62000' }])(
  'numbers that moved since the review send nothing and come back to be looked at: %o',
  async (moved) => {
    const now = { ...REVIEWED, ...moved };
    const { result, sent } = await confirm(now);
    expect(result).toMatchObject({ ok: false, reason: 'changed', preview: now });
    expect(sent).toEqual([]);
  },
);

// Catches: an order sent after the exchange already said no to it, or could not say what it holds or costs.
it.each([
  { orderable: false },
  { refusals: [{ code: 'TEST.no', message: 'TEST no' }] },
  { holdAmount: null },
  { holdAsset: null },
  { estimatedFee: null },
  { feeAsset: null },
])('an order the exchange refuses at Confirm, or cannot price, is not sent: %o', async (no) => {
  const { result, sent } = await confirm({ ...REVIEWED, ...no });
  expect(result).toMatchObject({ ok: false, reason: 'error' });
  expect(sent).toEqual([]);
});

// Catches: somebody else's answer, or one that still needs recovery, called done; the ticket would open and the person would order again.
it.each([{ clientOrderId: 'desk:TEST-2' }, { symbol: 'ETH/USDT' }, { recoveryRequired: true }])(
  'an answer that does not settle this order leaves it uncertain: %o',
  async (other) => {
    const { result, sent } = await confirm(REVIEWED, { ...PLACED, ...other });
    expect(result).toMatchObject({ ok: false, reason: 'uncertain' });
    expect(sent).toHaveLength(1);
  },
);
