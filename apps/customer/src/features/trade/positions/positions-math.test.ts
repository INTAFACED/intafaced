import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '../venue-api';
import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { preLiquidationStop } from './positions-math';

// J-derivatives-05 #1 #2: the room's figures from the venue's own position and fills. Every figure is TEST.

const position = (over: Partial<VenuePosition> = {}): VenuePosition => ({
  symbol: 'BTC-PERP',
  side: 'long',
  size: '0.03',
  entryPrice: '60000',
  markPrice: '60010',
  unrealisedPnl: '0.3',
  marginMode: 'isolated',
  margin: '180',
  leverageBps: 100_000,
  liquidationPrice: { known: true, value: '54300' },
  maintenanceMargin: { known: true, value: '9' },
  ...over,
});

// J-derivatives-06 #5: the mark at which the margin ratio (maintenance 9 over margin 180 and its result) reaches a level.
describe('preLiquidationStop', () => {
  it('lands on the venue price rule, 5 significant figures as well as the tick, still toward the price now (#13297)', () => {
    // 54909.0909… is 54909.1 on a 0.1 tick, 6 significant figures the venue refuses: a long's goes up to 54910.
    const long = preLiquidationStop(position(), '33', '0.1');
    expect(long).toEqual({ ok: true, trigger: '54910' });
    expect(long.ok && onVenuePriceRule(long.trigger, '0.1', 'down')).toBe('54910');
    // A short's 65090.9090… goes down to 65090, never past the level.
    const short = position({ side: 'short', markPrice: '59990', unrealisedPnl: '0.3' });
    expect(preLiquidationStop(short, '33', '0.1')).toEqual({ ok: true, trigger: '65090' });
    // A cheap market: 8.6 ÷ 0.3 = 28.666…; 1.5 + (28.666… − 300) ÷ 1000 = 1.228666…. Its 0.00001 tick allows 1.22867,
    // 5 significant figures allow only 4 places: up to 1.2287.
    const cheap = position({
      size: '1000',
      entryPrice: '1.5',
      markPrice: '1.5',
      margin: '300',
      maintenanceMargin: { known: true, value: '8.6' },
    });
    expect(preLiquidationStop(cheap, '30', '0.00001')).toEqual({ ok: true, trigger: '1.2287' });
  });
});
