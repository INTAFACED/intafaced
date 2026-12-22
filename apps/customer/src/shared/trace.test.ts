import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { exposure, moveCase, projectedAccount, scenario, shiftOf } from './trace';
import { dec } from '../data/decimal';

describe('Spot and leveraged exposure', () => {
  // Catches: assuming a dollar peg, treating the cost as the loss, or projecting a sale larger than the holding.
  it('revalues the cash and the acquired units at their separate marks', () => {
    const view = { spot: '100', total: '1000', mark: '20', cashMark: '0.98' };
    expect(projectedAccount(view, '2', '45', true).total).toBe('995.9');
    expect(projectedAccount(view, '2', '40', false).total).toBe('999.2');
    expect(projectedAccount(view, '6', '40', false).total).toBeNull();
    expect(projectedAccount({ ...view, cashMark: null }, '2', '40', true).after).toBeNull();
    expect(projectedAccount(view, null, null, true).before).toBe('0.1');
  });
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
  // Catches: words that call a smaller loss a gain, or a flip from short to long a bigger loss.
  it('says in plain words how the trade changes the gain or loss', () => {
    expect(shiftOf('-2842.84', '-2867.84')).toEqual({ kind: 'grows', of: 'loss', by: '25' });
    expect(shiftOf('-2842.84', '-2800')).toEqual({ kind: 'shrinks', of: 'loss', by: '42.84' });
    expect(shiftOf('120', '150')).toEqual({ kind: 'grows', of: 'gain', by: '30' });
    expect(shiftOf('-40', '15')).toEqual({ kind: 'turns', to: 'gain', by: '15' });
    expect(shiftOf('0', '-9.5')).toEqual({ kind: 'opens', to: 'loss', by: '9.5' });
    expect(shiftOf('-12', '0')).toEqual({ kind: 'clears' });
    expect(shiftOf('7', '7')).toEqual({ kind: 'same' });
    expect(shiftOf(null, '7')).toBeNull();
  });
});
