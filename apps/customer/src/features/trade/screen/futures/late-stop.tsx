import { fmtPrice } from '../../../../data';
import { displayAmount } from '../../../../shared/money';
import type { VenuePosition } from '../../venue-api';
import { lateStop } from './exit-figures';
import { futuresVenueCopy } from './venue-copy';

type Held = Pick<VenuePosition, 'side' | 'liquidationPrice'>;

/** The one sentence for a stop that the liquidation comes before, or null: also while the exchange doesn't say where that is. */
export function useLateStopWords(): (held: Held | null, stop: string | null | undefined, tick?: string | null) => string | null {
  const { t } = futuresVenueCopy.useCopy();
  return (held, stop, tick = null) => {
    if (!held?.liquidationPrice.known || !stop || !lateStop(held, stop)) return null;
    const said = { stop: displayAmount(stop), liquidation: fmtPrice(held.liquidationPrice.value, tick) };
    return t(held.side === 'long' ? 'Stop past liquidation long' : 'Stop past liquidation short', said);
  };
}

/** Every review of a stop says it before the yes. */
export function LateStop({ held, stop, tick }: { held: Held | null; stop: string | null | undefined; tick?: string | undefined }) {
  const said = useLateStopWords()(held, stop, tick);
  if (said === null) return null;
  return (
    <p className="lt-callout lt-callout-warn" role="alert" data-testid="late-stop">
      {said}
    </p>
  );
}
