import type { Ref } from 'react';
import type { VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../../features/trade/venue-api';
import type { RunAction } from '../../../features/trade/venue/VenueKit';
import { FlattenHold, type FlattenHoldHandle } from './VenueFlatten';
import { RiskStrip } from './RiskStrip';
import type { NetAt, WhyUnknown } from './risk-strip';
import { closeWorstPrice } from './venue-figures';

export interface VenueRiskRowProps {
  status: VenueUp;
  perps: VenueMarket[];
  market: VenueMarket;
  owner: string | null;
  /** Null while the venue's positions read has no answer: the flatten hold then counts nothing and holds back. */
  positions: VenuePosition[] | null;
  orders: VenueOrder[];
  netAt: NetAt;
  whyUnknown: WhyUnknown;
  run: RunAction;
  heldKey: (venueClientOrderId: string) => string | undefined;
  onSettled: () => void;
  /** The flatten hold's start and let-go, for the perp desk's F key. */
  flattenHold?: Ref<FlattenHoldHandle>;
}

/** The risk strip and the flatten hold. */
export function VenueRiskRow({
  status,
  perps,
  market,
  owner,
  positions,
  orders,
  netAt,
  whyUnknown,
  run,
  heldKey,
  onSettled,
  flattenHold,
}: VenueRiskRowProps) {
  return (
    <div className="xd-risk-row">
      <RiskStrip positions={positions ?? []} orders={orders} quote={market.quoteAsset} netAt={netAt} whyUnknown={whyUnknown} />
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
