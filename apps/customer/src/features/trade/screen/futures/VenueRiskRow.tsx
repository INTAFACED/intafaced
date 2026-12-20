import type { Ref } from 'react';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import type { RunAction } from '../../venue/VenueKit';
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
  /** Whether `orders` is a read of the venue now; when it isn't, the stop and target totals say so instead of none set. */
  ordersRead?: 'answered' | 'waiting' | 'failed';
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
  ordersRead = 'answered',
  netAt,
  whyUnknown,
  run,
  heldKey,
  onSettled,
  flattenHold,
}: VenueRiskRowProps) {
  return (
    <div className="xd-risk-row">
      <RiskStrip
        positions={positions ?? []}
        orders={ordersRead === 'answered' ? orders : null}
        ordersFailed={ordersRead === 'failed'}
        quote={market.quoteAsset}
        netAt={netAt}
        whyUnknown={whyUnknown}
      />
      {owner ? (
        <FlattenHold
          positions={positions}
          orders={orders}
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
