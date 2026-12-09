/**
 * Unit card — fetchMarkets must not invent perp contract or funding fields
 * 1. Promise: presentCcxtMarket publishes contractSize only from the stored listing (D-instruments-03 exposes it;
 *    a row that never recorded one stays null) and hard-nulls leverage min; no funding quote
 * 2. Break: listing copies 1 as contractSize or puts fundingRate / nextFunding on the market
 * 3. Done bar: contractSize is null unless stored; the other fields are null or absent on the presenter
 * 4. Class N
 * 5. Paths: svc-trade/src/public-rest.ts
 * 6. RED: contractSize: '1' or fundingRate: inside presentCcxtMarket
 * 7. Collision: none — #1930 pins presentTicker 24h; this pins the market listing
 */

import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { fakeMarket, presentCcxtMarket } from '../public-rest.js';

describe('listed markets do not invent perp contract or funding fields', () => {
  it('on every kind, style, stored size, expiry and flag, invents no contract size, expiry, leverage min or funding quote', () => {
    const expiry = new Date('2026-12-26T08:00:00.000Z');
    for (const kind of ['spot', 'futures', 'options'] as const) {
      for (const futuresContractStyle of [undefined, null, 'perpetual', 'dated'] as const) {
        for (const futuresExpiryAt of [undefined, null, expiry, new Date(Number.NaN)] as const) {
          for (const contractSize of [undefined, null, parseAmount('0.01'), parseAmount('1')] as const) {
            for (const flags of [{}, { futuresOrderable: true, futuresMaxLeverage: '5' }, { futuresMaxLeverage: null }]) {
              const market = {
                ...fakeMarket({ symbol: 'BTC/USDT-261226', kind }),
                ...(futuresContractStyle !== undefined ? { futuresContractStyle } : {}),
                ...(futuresExpiryAt !== undefined ? { futuresExpiryAt } : {}),
                ...(contractSize !== undefined ? { contractSize } : {}),
              };
              const wire = presentCcxtMarket(market as never, 0, flags);
              const label = `${kind} ${String(futuresContractStyle)} ${String(futuresExpiryAt)} ${String(contractSize)} ${JSON.stringify(flags)}`;
              const listedExpiry =
                kind === 'futures' &&
                futuresContractStyle === 'dated' &&
                futuresExpiryAt instanceof Date &&
                !Number.isNaN(futuresExpiryAt.getTime())
                  ? futuresExpiryAt
                  : null;
              expect(wire.contractSize, label).toBe(kind === 'futures' && contractSize != null ? formatAmount(contractSize) : null);
              expect(wire.expiry, label).toBe(listedExpiry ? listedExpiry.getTime() : null);
              expect(wire.expiryDatetime, label).toBe(listedExpiry ? listedExpiry.toISOString() : null);
              expect(wire.limits.leverage.min, label).toBeNull();
              expect(JSON.stringify(wire), label).not.toMatch(/fundingRate|nextFundingTimestamp|indexPrice/);
            }
          }
        }
      }
    }
  });
});
