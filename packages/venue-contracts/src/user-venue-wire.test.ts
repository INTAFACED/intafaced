import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { VenueWireError, decodeVenueWire, encodeVenueWire } from './user-venue-wire.js';
import type { PreparedVenueAction, UserVenueBalance, UserVenueMarket } from './user-venue.js';

describe('user-venue wire', () => {
  const prepared: PreparedVenueAction = {
    venueId: 'v',
    account: { venueId: 'v', owner: '0xabc', subAccount: null },
    signer: { role: 'owner', address: '0xabc' },
    intent: { kind: 'approve_agent', agentAddress: '0xdef', agentName: 'bot', validUntil: new Date('2026-12-01T00:00:00.000Z') },
    nonce: '1762628400000000',
    venueClientOrderId: null,
    typedData: { message: { amount: 1, nonce: '1' } },
    digest: '0x1',
    builderFee: { builder: '0xb', feeBps: parseAmount('0.000000000000000001') },
    preparedAt: new Date('2026-11-08T19:00:00.000Z'),
  };

  it("carries a fill's position before it (#13794) as a decimal string both ways, and a fill without one stays without", () => {
    const fill = { fillId: 'f1', price: parseAmount('2000'), amount: parseAmount('0.02'), positionBefore: parseAmount('-0.05') };
    const json = JSON.parse(JSON.stringify(encodeVenueWire(fill)));
    expect(json.positionBefore).toBe('-0.05');
    expect(decodeVenueWire(json)).toEqual(fill);
    const { positionBefore: _p, ...without } = fill;
    expect(decodeVenueWire(JSON.parse(JSON.stringify(encodeVenueWire(without))))).toEqual(without);
    expect(() => decodeVenueWire({ positionBefore: 0.05 })).toThrow(/decimal string/);
  });

  it("carries a balance's lock split (J-portfolio-01 #4) as decimal strings both ways", () => {
    const balance: UserVenueBalance = {
      asset: 'USDC',
      free: parseAmount('280'),
      locked: parseAmount('720'),
      total: parseAmount('1000'),
      lockedBy: { inOrders: parseAmount('20'), margin: parseAmount('600'), staked: parseAmount('100') },
    };
    const wire = JSON.parse(JSON.stringify(encodeVenueWire(balance)));
    expect(wire.lockedBy).toEqual({ inOrders: '20', margin: '600', staked: '100' });
    expect(decodeVenueWire<UserVenueBalance>(wire)).toEqual(balance);
    expect(() => decodeVenueWire({ ...wire, lockedBy: { ...wire.lockedBy, staked: 100 } })).toThrow(VenueWireError);
  });

  it('round-trips a funding payment the venue booked with no mark as null, and a named mark as a decimal string', () => {
    const payment = { paymentId: '1:ETH', markPrice: null, amount: parseAmount('-0.5'), periodAt: new Date('2026-12-03T23:00:00.000Z') };
    // What the codec decodes, or the words it refused with: a refusal fails the check, never passes it.
    const decoded = (wire: unknown) => {
      try {
        return decodeVenueWire(wire);
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    };
    expect(decoded(JSON.parse(JSON.stringify(encodeVenueWire([payment]))))).toEqual([payment]);
    expect(decoded({ markPrice: '2000.5' })).toEqual({ markPrice: parseAmount('2000.5') });
    expect(() => decodeVenueWire({ markPrice: 2000 })).toThrow(/decimal string/);
  });

  it("round-trips a market's dynamic price band (J-derivatives-02 #8) as decimal strings and refuses JSON numbers", () => {
    const band = {
      known: true,
      value: {
        widthBps: parseAmount('1200'),
        usualWidthBps: parseAmount('500'),
        bandReference: parseAmount('100'),
        bandLow: parseAmount('88'),
        bandHigh: parseAmount('112'),
        widened: true,
        reason: 'TEST widened',
      },
    };
    const wire = JSON.parse(JSON.stringify(encodeVenueWire({ priceBand: band })));
    expect(wire.priceBand.value).toEqual({
      widthBps: '1200',
      usualWidthBps: '500',
      bandReference: '100',
      bandLow: '88',
      bandHigh: '112',
      widened: true,
      reason: 'TEST widened',
    });
    expect(decodeVenueWire<{ priceBand: typeof band }>(wire).priceBand).toEqual(band);
    expect(decodeVenueWire({ symbol: 'XRSK-PERP', widthBps: null })).toEqual({ symbol: 'XRSK-PERP', widthBps: null });
    expect(() => decodeVenueWire({ priceBand: { known: true, value: { ...wire.priceBand.value, widthBps: 1200 } } })).toThrow(
      VenueWireError,
    );
  });

  it('refuses a non-decimal price in a known market mark (#9973)', () => {
    expect(() =>
      decodeVenueWire<Pick<UserVenueMarket, 'mark'>>({
        mark: { known: true, value: 'unavailable' },
      }),
    ).toThrow(VenueWireError);
    expect(() => decodeVenueWire({ fee: { known: true, value: 'n/a' } })).toThrow(VenueWireError);
    // A `value` that is a venue's own word, not money, still passes through.
    expect(decodeVenueWire({ selfTrade: { known: true, value: 'cancel_new' } })).toEqual({
      selfTrade: { known: true, value: 'cancel_new' },
    });
  });
});
