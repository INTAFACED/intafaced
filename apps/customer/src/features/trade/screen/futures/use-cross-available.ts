import type { VenueMarket } from '../../venue-api';
import { useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/VenueKit';

export function useCrossAvailable(market: VenueMarket, on: { owner: string; wanted?: boolean }) {
  const venue = useVenueApi();
  const { owner, wanted = true } = on;
  const drawsOnDeployersAccount = market.listedBy?.known === true && market.listedBy.value.kind === 'hip3';
  const account = wanted && market.marginModes.includes('cross') && !drawsOnDeployersAccount ? owner : null;
  const read = useVenueRead(
    (signal) => (account ? venue.accountSummary(account, signal) : Promise.resolve(null)),
    `perps-account-summary:${account ?? ''}`,
    60_000,
  );
  const free = account ? read.data?.value.crossAvailable : undefined;
  return { free: free?.known ? free.value : null, reading: account !== null && read.data === null && read.failure === null };
}
