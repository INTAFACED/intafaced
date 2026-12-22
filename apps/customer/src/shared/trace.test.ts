import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { exposure, moveCase, scenario } from './trace';
import { dec } from '../data/decimal';

describe('Spot and leveraged exposure', () => {
  // Catches: counting a short as a long or treating margin as the value exposed, which reverses the loss shown before review.
  it('nets signed mark notionals and applies the move once to the fee-adjusted fill', () => {
    const short: VenuePosition = {
      symbol: 'SOL-PERP',
      side: 'short',
      size: '120',
      entryPrice: '183',
      markPrice: '184.6',
      marginMode: 'cross',
      margin: '4000',
      leverageBps: 50000,
      unrealisedPnl: '-192',
      liquidationPrice: { known: true, value: '203.06' },
    };
    const position = exposure('8860.8', [short]);
    expect(dec(position.net)).toBe(dec('-13291.2'));
    expect(dec(position.distance)).toBe(dec('0.1'));
    const buy = scenario(position.net, '184.6', '2.5', 'buy', -5);
    expect(dec(buy.now)).toBe(dec('664.56'));
    expect(dec(buy.projected)).toBe(dec('641.485'));
    expect(dec(scenario(buy.after, '184.6', '2.5', 'sell', -5).projected)).toBe(dec(buy.now));
    const hedged = exposure('22152', [short]);
    expect(dec(hedged.net)).toBe(0n);
    expect(exposure(null, [short]).net).toBeNull();
    expect(exposure('8860.8', null).net).toBeNull();
    expect(scenario(position.net, '184.6', null, 'buy', -5).projected).toBeNull();
  });
  // Catches: a ladder that reads the move before the trade as the move after it, or adds the fee-free impact to the old total.
  it('prices each move on the account before and after the previewed trade', () => {
    const view = { net: '56856.8', mark: '184.6', total: '338202.27' };
    const before = moveCase(view, null, -5);
    expect(dec(before.mark)).toBe(dec('175.37'));
    expect(dec(before.now)).toBe(dec('-2842.84'));
    expect(before.after).toBeNull();
    expect(dec(before.account)).toBe(dec('335359.43'));
    const after = moveCase(view, { side: 'buy', units: '2.5', total: '338201.77' }, -5);
    expect(dec(after.after)).toBe(dec('-2865.915'));
    expect(dec(after.difference)).toBe(dec('-23.075'));
    expect(dec(after.account)).toBe(dec('335335.855'));
    expect(moveCase({ ...view, total: null }, null, 1).account).toBeNull();
  });
});
