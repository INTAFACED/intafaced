import { useMemo } from 'react';
import { useVenueTickers } from '../../../../data';
import type { VenueMarket } from '../../venue-api';
import { priceStepOf } from '../perps/price-step';

export function useSpotMarketsAsShown(markets: readonly VenueMarket[], onDesk: VenueMarket): VenueMarket[] {
  const read = useVenueTickers();
  const day = read.status === 'ready' ? read.data.value : null;
  const steps = markets
    .filter((one) => one.kind === 'spot')
    .map((one) => priceStepOf(one, day?.[one.symbol]?.last ?? null))
    .join('|');
  return useMemo(() => {
    const step = steps.split('|');
    return markets
      .filter((one) => one.kind === 'spot')
      .map((one, i) => (one.symbol === onDesk.symbol ? onDesk : one.tickSize === step[i] ? one : { ...one, tickSize: step[i]! }));
  }, [markets, onDesk, steps]);
}
