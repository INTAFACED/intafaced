import { expect, it } from 'vitest';
import { costRows } from './cost';
import { planOrder } from './order-plan';

const btc = { baseAsset: 'BTC', quoteAsset: 'USDC', price: '64321.57' };

// Catches: a size, value, fee or total of the form that /trade/buy draws while the venue is off, rounded or rounded the other way
// (#17294): each is text to a type, and no other test calls these sums.
it('works out what 1,271.99 USDC buys, and what a buy and a sell of it cost at most and bring in at least', () => {
  // 1,271.99 / 64,321.57 = 0.0197755, in lots of 0.00001 and never more than was typed
  const plan = planOrder({ ...btc, unit: 'quote', amount: '1271.99', lot: '0.00001', minAmount: null, minCost: null });
  expect(plan).toMatchObject({ ok: true, base: '0.01977', notional: '1271.6374389' });
  // At most 1,284.3538983, so it says a cent that is enough
  expect(
    costRows({
      ...btc,
      side: 'buy',
      base: '0.01977',
      preview: { estimatedFee: '0.0000138439', feeAsset: 'BTC', protectionPrice: '64964.79' },
    }),
  ).toEqual({
    estimated: '1271.6374389',
    fee: { amount: '0.0000138439', asset: 'BTC', usd: '0.890461382923' },
    get: { kind: 'coin', amount: '0.0197561561', afterFee: true },
    limit: '1284.36',
  });
  // At least 1,257.6493420611 after the fee, so it says a cent that is there
  expect(
    costRows({
      ...btc,
      side: 'sell',
      base: '0.01977',
      preview: { estimatedFee: '1.2716374389', feeAsset: 'USDC', protectionPrice: '63678.35' },
    }),
  ).toEqual({
    estimated: '1271.6374389',
    fee: { amount: '1.2716374389', asset: 'USDC', usd: '1.2716374389' },
    get: { kind: 'money', amount: '1270.3658014611' },
    limit: '1257.64',
  });
});
