import type { VenueMarket, VenuePosition } from '../../venue-api';
import { useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/VenueKit';

type HeldNow = readonly Pick<VenuePosition, 'symbol' | 'side' | 'size'>[] | null;

export function useCrossAvailable(
  market: Pick<VenueMarket, 'marginModes' | 'listedBy'>,
  on: { owner: string; venueId: string; wanted?: boolean; heldNow?: HeldNow },
) {
  const venue = useVenueApi();
  const { owner, venueId, wanted = true, heldNow = null } = on;
  const heldWhenAsked = (heldNow ?? []).map((held) => `${held.symbol}:${held.side}:${held.size}`).join(' ');
  const drawsOnDeployersAccount = market.listedBy?.known === true && market.listedBy.value.kind === 'hip3';
  const account = wanted && market.marginModes.includes('cross') && !drawsOnDeployersAccount ? owner : null;
  const read = useVenueRead(
    (signal) => (account ? venue.accountSummary(account, signal, venueId) : Promise.resolve(null)),
    `calc-account-summary:${venueId}:${account ?? ''}:${heldWhenAsked}`,
    60_000,
  );
  const free = account ? read.data?.value.crossAvailable : undefined;
  return { free: free?.known ? free.value : null, reading: account !== null && read.data === null && read.failure === null };
}
