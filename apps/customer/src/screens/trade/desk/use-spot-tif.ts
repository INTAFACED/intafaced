import { useState } from 'react';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { useDeskSettings } from '../perps/desk-settings';
import { offeredTif, type DeskTif } from './venue-desk';

export function useSpotTif(market: VenueMarket): [DeskTif, (next: DeskTif) => void] {
  const [chosen, setChosen] = useState<DeskTif | null>(null);
  const { record } = useDeskSettings();
  const kept = record.status === 'ready' ? record.value.orders?.spot?.timeInForce : undefined;
  return [chosen ?? (kept && offeredTif(market, kept)) ?? 'GTC', setChosen];
}
