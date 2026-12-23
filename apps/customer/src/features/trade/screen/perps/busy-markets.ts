import { useMemo } from 'react';
import { useVenueTickers, venuePrices } from '../../../../data';
import type { VenueMarket } from '../../venue-api';
import { busiestFirst } from './markets-logic';

export function useBusiestFirst(markets: readonly VenueMarket[]): { symbols: readonly string[]; settled: boolean } {
  const read = useVenueTickers({ withMarks: false });
  const ranked = useMemo(() => {
    const prices = venuePrices(read);
    return busiestFirst(markets, prices.status === 'ready' ? prices.data : {}).join(' ');
  }, [markets, read]);
  const settled = read.status !== 'loading';
  return useMemo(() => ({ symbols: ranked ? ranked.split(' ') : [], settled }), [ranked, settled]);
}
