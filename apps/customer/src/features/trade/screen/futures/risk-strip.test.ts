import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '../../venue-api';
import { dec, str } from '../../../../data/decimal';
import { netAt, type FeeBasis } from './exit-figures';
import { sizeFromRisk } from './risk-strip';

const position = (over: Partial<VenuePosition>): VenuePosition =>
  ({
    symbol: 'BTC-PERP',
    side: 'long',
    size: '0.5',
    entryPrice: '96000',
    markPrice: '97000',
    unrealisedPnl: '500',
    liquidationPrice: { known: false, none: true },
    ...over,
  }) as VenuePosition;

// 0.1 USDC paid on the way in, and 5 bps to close.
const basis: FeeBasis = { ok: true, openingFees: dec('0.1')!, closeFeeBps: dec('5')!, trade: null };

describe('an exit for a part of a position', () => {
  const eth = position({ symbol: 'ETH-PERP', size: '0.5', entryPrice: '2000', markPrice: '2010', unrealisedPnl: '5' });

  // Catches: the opening fees counted in full on every slice, or lost to rounding, so partial exits add up to more or less than closing the whole; no other test closes a slice.
  it('the slices of one position share its opening fees exactly', () => {
    const a = netAt(eth, '1900', basis, { size: '0.1', before: '0' });
    const b = netAt(eth, '1900', basis, { size: '0.4', before: '0.1' });
    expect(str(dec(a)! + dec(b)!)).toBe(netAt(eth, '1900', basis));
    expect([netAt(eth, '1900', basis), a]).toEqual(['-50.575', '-10.115']);
    expect(netAt(eth, '1900', basis, { size: '0.4', before: '0.2' })).toBeNull();
  });
});

describe('sizeFromRisk', () => {
  const fees = { venueInBps: '4.5', venueOutBps: '4.5', builderBps: '1' };
  const base = { risk: '50', entry: '3000', stop: '2950', mark: '3000', lot: '0.001', side: 'buy' as const, fees, minNotional: null };
  it('refuses, naming why, rather than guessing', () => {
    expect(sizeFromRisk({ ...base, stop: '' })).toEqual({ ok: false, reason: 'no_stop' });
    expect(sizeFromRisk({ ...base, entry: null })).toEqual({ ok: false, reason: 'no_entry' });
    expect(sizeFromRisk({ ...base, risk: 'abc' })).toEqual({ ok: false, reason: 'no_risk' });
    expect(sizeFromRisk({ ...base, fees: { ...fees, builderBps: null } })).toEqual({ ok: false, reason: 'fee_unpublished' });
    expect(sizeFromRisk({ ...base, fees: { ...fees, venueOutBps: null } })).toEqual({ ok: false, reason: 'fee_unpublished' });
    const unread = { ...fees, venueUnread: true };
    expect(sizeFromRisk({ ...base, fees: { ...unread, venueOutBps: null } })).toEqual({ ok: false, reason: 'fee_unread' });
    expect(sizeFromRisk({ ...base, fees: { ...unread, builderBps: null } })).toEqual({ ok: false, reason: 'fee_unpublished' });
  });
});
