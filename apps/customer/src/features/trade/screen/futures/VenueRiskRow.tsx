import type { Ref } from 'react';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { saidBy } from '../../venue/last-said';
import { VENUE_POLL_MS } from '../../venue/poll';
import { useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/venue-words';
import type { RunAction } from '../../venue/VenueKit';
import { useOnDesk } from '../summit/on-desk';
import { FlattenHold, type FlattenHoldHandle } from './VenueFlatten';
import { RiskStrip } from './RiskStrip';
import type { NetAt, WhyUnknown } from './risk-strip';
import { closeWorstPrice } from './close-prices';

export interface VenueRiskRowProps {
  status: VenueUp;
  perps: VenueMarket[];
  market: VenueMarket;
  owner: string | null;
  positions: VenuePosition[] | null;
  orders: VenueOrder[];
  ordersRead: 'answered' | 'waiting' | 'failed';
  quiet: boolean;
  netAt: NetAt;
  whyUnknown: WhyUnknown;
  run: RunAction;
  heldKey: (venueClientOrderId: string) => string | undefined;
  onSettled: () => void;
  flattenHold?: Ref<FlattenHoldHandle>;
}

export function VenueRiskRow({
  status,
  perps,
  market,
  owner,
  positions,
  orders,
  ordersRead,
  quiet,
  netAt,
  whyUnknown,
  run,
  heldKey,
  onSettled,
  flattenHold,
}: VenueRiskRowProps) {
  const venue = useVenueApi();
  const key = useOnDesk() && owner ? `protections:${owner}` : null;
  const exits = useVenueRead((signal) => venue.protections(owner!, signal), key, VENUE_POLL_MS);
  return (
    <div className="xd-risk-row">
      <RiskStrip
        positions={positions ?? []}
        orders={ordersRead === 'answered' ? orders : null}
        protections={saidBy(exits).data?.protections ?? null}
        ordersFailed={ordersRead === 'failed'}
        quote={market.quoteAsset}
        netAt={netAt}
        whyUnknown={whyUnknown}
      />
      {owner ? (
        <FlattenHold
          positions={positions}
          orders={orders}
          quiet={quiet}
          markets={perps}
          owner={owner}
          run={run}
          closeSlippageBps={status.closeSlippageBps ?? null}
          closeWorst={closeWorstPrice}
          cancelsPerAction={status.cancelsPerAction ?? null}
          heldKey={heldKey}
          venueName={status.venue.displayName}
          onSettled={onSettled}
          handle={flattenHold}
        />
      ) : null}
    </div>
  );
}
