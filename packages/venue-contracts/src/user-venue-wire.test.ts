import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueWireError, decodeVenueWire, encodeVenueWire } from './user-venue-wire.js';
import type { UserVenueBalanceGlance, UserVenueMarket } from './user-venue.js';

describe('user-venue wire', () => {
  it("carries a fill's position before it (#13794) as a decimal string both ways, and a fill without one stays without", () => {
    const fill = { fillId: 'f1', price: parseAmount('2000'), amount: parseAmount('0.02'), positionBefore: parseAmount('-0.05') };
    const json = JSON.parse(JSON.stringify(encodeVenueWire(fill)));
    expect(json.positionBefore).toBe('-0.05');
    expect(decodeVenueWire(json)).toEqual(fill);
    const { positionBefore: _p, ...without } = fill;
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(without))))).toEqual(without);
    expect(() => decodeVenueWire({ positionBefore: 0.05 })).toThrow(/decimal string/);
  });

  // Catches: a glance whose settled figure stays text, so every look for a fill or a deposit throws (#17287). `decodeVenueWire<T>` is a cast.
  it('carries the settled figure of a balance glance as an amount, and as null where the venue does not say', () => {
    for (const settled of [parseAmount('-900.5'), null]) {
      const glance: UserVenueBalanceGlance = {
        spot: [{ asset: 'USDC', total: parseAmount('50') }],
        perps: { asset: 'USDC-PERP', total: parseAmount('99.5'), settled },
      };
      expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(glance))))).toEqual(glance);
    }
  });

  it('refuses a JSON number in a money field', () => {
    expect(() => decodeVenueWire({ amount: 0.1 })).toThrow(VenueWireError);
    expect(() => decodeVenueWire({ intent: { price: 60000 } })).toThrow(/decimal string/);
    expect(() => decodeVenueWire({ amount: '1e5' })).toThrow(VenueWireError);
  });

  it('refuses anything but a decimal string (or null where the type allows it) in an Amount field', () => {
    for (const bad of [{}, [], true, null, ['1']]) {
      expect(() => decodeVenueWire({ intent: { amount: bad } })).toThrow(/amount must be a decimal string/);
    }
    expect(() => decodeVenueWire({ price: { value: '1' } })).toThrow(VenueWireError);
    expect(() => decodeVenueWire({ balances: [{ free: false }] })).toThrow(/free must be a decimal string/);
    expect(decodeVenueWire({ averagePrice: null, realisedPnl: null })).toEqual({ averagePrice: null, realisedPnl: null });
    expect(decodeVenueWire({ maxOrderQty: '5', maxOrderNotional: null })).toEqual({
      maxOrderQty: parseAmount('5'),
      maxOrderNotional: null,
    });
    expect(() => decodeVenueWire({ maxOrderQty: 5 })).toThrow(/decimal string/);

    expect(() => decodeVenueWire({ maxOrderNotional: { value: '1' } })).toThrow(VenueWireError);
    expect(decodeVenueWire({ builderFee: { builder: '0xb', feeBps: '1' }, fee: { known: true, value: '0.5' } })).toEqual({
      builderFee: { builder: '0xb', feeBps: parseAmount('1') },
      fee: { known: true, value: parseAmount('0.5') },
    });
  });

  it('refuses a non-decimal price in a known market mark (#9973)', () => {
    expect(() =>
      decodeVenueWire<Pick<UserVenueMarket, 'mark'>>({
        mark: { known: true, value: 'unavailable' },
      }),
    ).toThrow(VenueWireError);
    expect(() => decodeVenueWire({ fee: { known: true, value: 'n/a' } })).toThrow(VenueWireError);
    expect(decodeVenueWire({ selfTrade: { known: true, value: 'cancel_new' } })).toEqual({
      selfTrade: { known: true, value: 'cancel_new' },
    });
  });
});
