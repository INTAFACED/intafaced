import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '@intafaced/contracts/trade-venue-door';
import { exposure, projectedAccount, scenario } from './trace';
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
});
