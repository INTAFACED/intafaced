import { parseAmount as a } from '@intafaced/ledger-client/money';
import { expect, it } from 'vitest';
import { didForTrades } from './run-result.js';
import { copyOrderKey, NEVER_LEFT, type Copied, type SignalOrder } from './signal-store.js';

const FOLLOW = '7b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d';
const RUN = '3c9d5b1e-6f2a-4d7c-9e8b-0a1b2c3d4e5f';
const id = (n: number): string => `follow:${FOLLOW}:${n}`;
const keyOf = (n: number, step: 'open' | 'close' = 'open'): string => copyOrderKey(RUN, id(n), { symbol: 'BTC-PERP', step });
const order = (n: number, more: Partial<SignalOrder> = {}): SignalOrder =>
  ({ userId: 'u', runId: RUN, actionKey: keyOf(n), reduceOnly: false, state: 'sent', ...more }) as SignalOrder;
const note = (n: number, why: string, isSent = false): Copied => ({ tradeId: id(n), symbol: 'BTC-PERP', at: new Date(0), isSent, why });
const fill = (name: string, side: 'buy' | 'sell', amount: string) => ({ venueClientOrderId: name, side, amount: a(amount) });
const did = (over: Partial<Parameters<typeof didForTrades>[1]>) =>
  Object.fromEntries(
    didForTrades(FOLLOW, { orders: [], notes: [], fills: [], nameOf: (key) => key, ...over }).map(({ id: of, ...one }) => [of, one]),
  );

// Catches: a position that nobody has told as if the copy held it, because somebody wanted it to.
it('says of a trade only what the exchange has and what was refused here', () => {
  const orders = [
    order(1),
    order(2, { state: 'refused' }),
    order(3, { state: 'unknown' }),
    order(4),
    order(4, { actionKey: keyOf(4, 'close'), reduceOnly: true }),
  ];
  const fills = [
    fill(`${keyOf(1)}:entry`, 'buy', '0.01'),
    fill(`${keyOf(1)}:entry`, 'buy', '0.02'),
    // They turned: the long is closed and a short stands, and both are one answer to one trade.
    fill(keyOf(4, 'close'), 'sell', '0.03'),
    fill(`${keyOf(4)}:entry`, 'sell', '0.05'),
    // Its person's own order, and a stop of the exchange's.
    fill('something else', 'buy', '9'),
  ];
  expect(did({ orders, fills, notes: [note(1, 'cut to fit', true), note(5, 'your daily limit')] })).toEqual({
    [id(1)]: { side: 'buy', size: a('0.03'), isOnItsWay: false, words: 'cut to fit' },
    [id(2)]: { side: null, size: a('0'), isOnItsWay: false, words: NEVER_LEFT },
    [id(3)]: { side: null, size: a('0'), isOnItsWay: true, words: null },
    [id(4)]: { side: 'sell', size: a('0.08'), isOnItsWay: false, words: null },
    [id(5)]: { side: null, size: a('0'), isOnItsWay: false, words: 'your daily limit' },
  });
});
it('doesn’t say "nothing" when nobody can read what was traded', () => {
  expect(did({ orders: [order(1)], fills: null, notes: [note(5, 'your daily limit')] })).toMatchObject({
    [id(1)]: { size: null, words: null },
    // It never had an order, so there is nothing to read.
    [id(5)]: { size: a('0'), words: 'your daily limit' },
  });
});
