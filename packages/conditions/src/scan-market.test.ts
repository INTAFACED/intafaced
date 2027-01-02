import { expect, it } from 'vitest';
import { groupOf } from './scan-market.js';

const unread = (baseAsset: string) => groupOf({ baseAsset, session: { known: false }, assetClass: 'crypto' });

// Catches: on 1 January 2027 Samsung, SK Hynix, the euro and the yen stood among the coins, because the calendar their group was read from had ended.
it('keeps a share, an index, a currency and a metal out of the coins when nobody knows their hours', () => {
  for (const share of ['SMSN', 'SKHX', 'HYUNDAI', 'ANDURIL', 'MINIMAX', 'PERP']) expect(unread(`xyz:${share}`), share).toBe('stock');
  for (const index of ['KR200', 'JP225', 'NIFTY', 'SP500']) expect(unread(`xyz:${index}`), index).toBe('index');
  for (const money of ['EUR', 'GBP', 'JPY']) expect(unread(`xyz:${money}`), money).toBe('currency');
  expect(unread('xyz:CL')).toBe('commodity');
  expect(unread('xyz:GOLD')).toBe('metal');
  for (const coin of ['BTC', 'STX', 'PAXG', 'para:BTCD']) expect(unread(coin), coin).toBe('crypto');
});
