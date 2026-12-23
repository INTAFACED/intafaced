import { useSession } from '../features/session/session';
import { useVenueMode } from '../features/trade/use-venue-mode';
import { betaRooms, setBetaAccess } from './beta-volt';

function useBetaAccess(): void {
  const beta = betaRooms() !== undefined;
  const { profiles, userId } = useSession();
  const venue = useVenueMode(!beta);
  if (beta)
    setBetaAccess({
      business: userId && profiles.status === 'ready' ? profiles.businesses.length > 0 : null,
      venue: venue.mode === 'on' ? true : userId && venue.mode === 'off' && !venue.unread ? false : null,
    });
}

export function BetaAccessSync() {
  useBetaAccess();
  return null;
}
