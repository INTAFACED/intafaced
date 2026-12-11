import { describe, expect, it } from 'vitest';
import type { VenuePosition } from '../venue-api';
import { onVenuePriceRule } from '@intafaced/contracts/venue-price';
import { preLiquidationStop } from './positions-math';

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



describe('preLiquidationStop', () => {
  it('lands on the venue price rule, 5 significant figures as well as the tick, still toward the price now (#13297)', () => {
    const long = preLiquidationStop(position(), '33', '0.1');
    expect(long).toEqual({ ok: true, trigger: '54910' });
    expect(long.ok && onVenuePriceRule(long.trigger, '0.1', 'down')).toBe('54910');
    const short = position({ side: 'short', markPrice: '59990', unrealisedPnl: '0.3' });
    expect(preLiquidationStop(short, '33', '0.1')).toEqual({ ok: true, trigger: '65090' });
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
