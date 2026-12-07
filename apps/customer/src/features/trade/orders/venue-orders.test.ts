import { describe, expect, it } from 'vitest';
import { historyQuery, readVenueParams } from './VenueOrders';

describe('VenueOrders query params (J-derivatives-04 #1 #2)', () => {
  it('forwards origin and label in historyQuery', () => {
    const q = historyQuery(readVenueParams('?product=venue&side=sell&status=filled&origin=stop&label=grid-7&size=50'), '0xabc');
    expect(q).toEqual({
      side: 'sell',
      status: 'filled',
      origin: 'stop',
      label: 'grid-7',
      limit: '50',
      before: '0xabc',
    });
  });
});
