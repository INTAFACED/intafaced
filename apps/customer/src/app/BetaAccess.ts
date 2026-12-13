import { useMemo } from 'react';
import { useSession } from '../features/session/session';
import { useVenueMode } from '../features/trade/use-venue-mode';
import { venueApi } from '../features/trade/venue-api';
import { useResource } from '../shared/resource';
import { betaRooms, setBetaAccess } from './beta-volt';

function useBetaAccess(): void {
  const beta = betaRooms() !== undefined;
  const { api, profiles, userId } = useSession();
  const venue = useVenueMode(!beta);
  const status = beta && venue.mode === 'on' && venue.status.available ? venue.status : null;
  const reads = useMemo(() => venueApi(api), [api]);
  const key = status ? `${userId ?? ''}:${status.venue.id}` : 'off';
  const answers = (read: (signal: AbortSignal) => Promise<{ ok: boolean }>) => async (signal: AbortSignal) => ({
    ok: true as const,
    data: status !== null && (await read(signal)).ok,
  });
  const staking = useResource(answers(reads.staking), `beta-staking:${key}`);
  const vaults = useResource(answers(reads.vaults), `beta-vaults:${key}`);
  const offered = (read: typeof staking.resource) => read.status === 'ready' && read.data;
  if (beta)
    setBetaAccess({
      business: profiles.status === 'ready' && profiles.businesses.length > 0,
      venue: venue.mode === 'on',
      staking: offered(staking.resource),
      vaults: offered(vaults.resource),
    });
}

export function BetaAccessSync() {
  useBetaAccess();
  return null;
}
