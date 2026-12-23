import { useMemo } from 'react';
import { parseAmount } from '../../../shared/money';
import { isNotOffered, type SpotConditionalView, type VenueFill } from '../venue-api';
import { useListingRead } from '../venue/live-listing';
import { useVenueRead } from '../venue/shared-read';
import { useVenueAccount, useVenueApi, VENUE_POLL_MS } from '../venue/VenueKit';
import type { HurtAccount } from './hurt';

export interface OwnRisk {
  readonly account: HurtAccount;
  readonly fills: readonly VenueFill[] | null;
  readonly spotOrders: readonly SpotConditionalView[] | null;
  /** When the exchange cancels every waiting order, stops too. Null when that is off, undefined when it isn't read. */
  readonly cancelsAt: string | null | undefined;
  /** A read that is still on its way: what it would say is missing, not unknown. */
  readonly reading: boolean;
}

/** Everything the answers about risk are worked out from. Nothing is read until somebody asks. */
export function useOwnRisk(owner: string | null, asked: boolean): { readonly own: OwnRisk | null; readonly failed: boolean } {
  const who = asked ? owner : null;
  const venue = useVenueApi();
  const read = useVenueAccount(who, { positions: true });
  const listing = useListingRead(who !== null);
  const keyed = (name: string) => (who === null ? null : `${name}:${who}`);
  const exits = useVenueRead((signal) => venue.protections(who!, signal), keyed('protections'), VENUE_POLL_MS);
  const mode = useVenueRead((signal) => venue.accountMode(who!, signal), keyed('risk-mode'), VENUE_POLL_MS);
  const summary = useVenueRead((signal) => venue.accountSummary(who!, signal), keyed('risk-summary'), VENUE_POLL_MS);
  const spot = useVenueRead((signal) => venue.spotOrders(who!, signal), keyed('spot-orders'), VENUE_POLL_MS);
  const cancel = useVenueRead((signal) => venue.scheduledCancel(who!, signal), who && `scheduled-cancel:${who}:on`, VENUE_POLL_MS);
  const positions = read.positions.data?.value ?? null;
  const orders = read.openOrders.data?.value ?? null;
  const fills = read.fills.data?.value ?? null;
  const markets = listing.data?.value ?? null;
  const protections = exits.data?.protections ?? null;
  const cross = summary.data?.value.crossAvailable;
  const crossAvailable = cross?.known ? cross.value : null;
  const accountMode = mode.data?.value.mode ?? null;
  const spotOrders = spot.data?.orders ?? null;
  const cancelsAt = cancel.data ? cancel.data.value.cancelsAt : cancel.failure && isNotOffered(cancel.failure) ? null : undefined;
  const reading = [read.openOrders, listing, exits, mode, summary, spot, cancel].some((one) => one.data === null && one.failure === null);
  const own = useMemo(
    (): OwnRisk | null =>
      positions && {
        account: {
          positions: positions.filter((position) => parseAmount(position.size) > 0n),
          orders,
          protections,
          markets,
          mode: accountMode,
          crossAvailable,
        },
        fills,
        spotOrders,
        cancelsAt,
        reading,
      },
    [positions, orders, protections, markets, accountMode, crossAvailable, fills, spotOrders, cancelsAt, reading],
  );
  return { own, failed: positions === null && read.positions.failure !== null };
}
