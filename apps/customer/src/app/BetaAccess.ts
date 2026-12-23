import { useSession } from '../features/session/session';
import { useVenueMode } from '../features/trade/use-venue-mode';
import { betaRooms, setBetaAccess } from './beta-volt';

function useBetaAccess(): void {
  const beta = betaRooms() !== undefined;
  const { profiles } = useSession();
  const venue = useVenueMode(!beta);
  if (beta)
    setBetaAccess({
      business: profiles.status === 'ready' && profiles.businesses.length > 0,
      venue: venue.mode === 'on',
    });
}

export function BetaAccessSync() {
  useBetaAccess();
  return null;
}
