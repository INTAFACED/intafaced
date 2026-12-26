import { it, expect } from 'vitest';
import { filledOrdersOf } from './answers.js';
import { questionBody } from './door.js';
import { ADDRESS } from './fake-exchange.testkit.js';

it('uses the filled reduce-only stop, never the trigger event alone, an entry or a target', () => {
  const order = { oid: 1, coin: 'BTC', origSz: '0.2', side: 'A', reduceOnly: true, orderType: 'Stop Market' };
  expect(JSON.parse(questionBody({ of: 'history', address: ADDRESS }))).toEqual({ type: 'historicalOrders', user: ADDRESS });
  const rows = filledOrdersOf([
    { order, status: 'triggered' },
    { order, status: 'filled' },
    { order: { ...order, oid: 2, reduceOnly: false }, status: 'filled' },
    { order: { ...order, oid: 3, orderType: 'Take Profit Market' }, status: 'filled' },
    { order: { ...order, oid: 4, orderType: 'Stop Limit' }, status: 'filled' },
    { order: { ...order, oid: 5 }, status: 'canceled' },
  ]);
  expect(rows.map((o) => [o.id, o.stop])).toEqual([
    ['1', true],
    ['2', false],
    ['3', false],
    ['4', true],
  ]);
});
