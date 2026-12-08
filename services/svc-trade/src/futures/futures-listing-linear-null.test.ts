/**
 * Unit card — fetchMarkets must not invent linear/inverse without a stored family
 * 1. Promise: presentCcxtMarket reads linear/inverse/settle only from the stored listing family and settle asset
 *    (D-instruments-03: the listing record now carries both); a row that recorded none stays null
 * 2. Break: linear: isSpot ? null : true (invented USDT-margined book)
 * 3. Done bar: linear/inverse/settle are null on the presenter for a listing without a stored family
 * 4. Class N
 * 5. Paths: svc-trade/src/public-rest.ts
 * 6. RED: linear: isSpot ? null : true
 * 7. Collision: none — #1939 pins contractSize/leverage; this pins contract type
 */

import { describe, expect, it } from 'vitest';
import { fakeMarket, presentCcxtMarket } from '../public-rest.js';

describe('listed markets do not invent linear/inverse without settle', () => {
  it('on every kind, family and settle asset, publishes only what the listing stored, never from the kind or symbol', () => {
    for (const kind of ['spot', 'futures', 'options'] as const) {
      for (const futuresFamily of [undefined, null, 'linear', 'inverse'] as const) {
        for (const futuresSettleAsset of [undefined, null, 'USDT', 'BTC'] as const) {
          for (const symbol of ['BTC/USDT', 'BTC/USDT-PERP', 'BTC/USD:BTC', 'BTC/USDT-261226']) {
            const market = {
              ...fakeMarket({ symbol, kind, quoteAsset: 'USDT' }),
              ...(futuresFamily !== undefined ? { futuresFamily } : {}),
              ...(futuresSettleAsset !== undefined ? { futuresSettleAsset } : {}),
            };
            const wire = presentCcxtMarket(market as never);
            const family = kind === 'futures' ? (futuresFamily ?? null) : null;
            const settle = kind === 'futures' ? (futuresSettleAsset ?? null) : null;
            const label = `${kind} ${String(futuresFamily)} ${String(futuresSettleAsset)} ${symbol}`;
            expect(
              { linear: wire.linear, inverse: wire.inverse, family: wire.family, settle: wire.settle, settleAsset: wire.settleAsset },
              label,
            ).toEqual({
              linear: family === null ? null : family === 'linear',
              inverse: family === null ? null : family === 'inverse',
              family,
              settle,
              settleAsset: settle,
            });
          }
        }
      }
    }
  });
});
