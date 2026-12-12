import type { VenueMode } from '../../use-venue-mode';
import { VenueTradeRoom } from '../venue-trade/VenueTrade';

export function VenueConvertRoom({
  mode,
  asked,
}: {
  mode: Extract<VenueMode, { mode: 'on' }>;
  asked: { from: string | null; to: string | null };
}) {
  return <VenueTradeRoom mode={mode} tab="convert" asked={{ asset: null, ...asked }} />;
}
