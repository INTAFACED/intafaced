import { useState } from 'react';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { useDeskSettings } from '../perps/desk-settings';
import { offeredTif, type DeskTif } from './venue-desk';

export function useSpotDefaults(market: VenueMarket): { tif: DeskTif; setTif: (next: DeskTif) => void; sizeUnit: 'base' | 'quote' } {
  const [chosen, setChosen] = useState<DeskTif | null>(null);
  const { record } = useDeskSettings();
  const kept = 'value' in record ? record.value?.orders?.spot : undefined;
  return {
    tif: chosen ?? (kept?.timeInForce && offeredTif(market, kept.timeInForce === 'ALO' ? 'GTC' : kept.timeInForce)) ?? 'GTC',
    setTif: setChosen,
    sizeUnit: kept?.sizeUnit === 'quote' ? 'quote' : 'base',
  };
}
