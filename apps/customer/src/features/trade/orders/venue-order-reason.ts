import { parseAmount } from '../../../shared/money';
import type { VenueOrder } from '../venue-api';
import { entryKindOf } from '../venue/waiting-entry';
import type { venueOrdersCopy } from './venue-orders-copy';

const VENUE_REASONS = ['position_closed', 'linked', 'entry_ended', 'scheduled_cancel', 'self_trade', 'margin'] as const;
export type WhyKey = (typeof VENUE_REASONS)[number] | 'rejected' | 'none';

type Ended = Pick<VenueOrder, 'status' | 'cancelReason' | 'filled' | 'reduceOnly' | 'origin' | 'trigger'>;

export function whyKey(o: Ended): WhyKey {
  const said = VENUE_REASONS.find((reason) => reason === o.cancelReason);
  if (said) return said;
  return o.status === 'rejected' && o.trigger?.failure ? 'rejected' : 'none';
}

/** The venue says only that margin was short. What the order was, how it ended and what it filled say the rest. */
function shortOfMargin(o: Ended) {
  const refused = o.status === 'rejected';
  if (o.reduceOnly) return refused ? 'reasonClosingMarginRefused' : 'reasonClosingMargin';
  if (parseAmount(o.filled) > 0n) return 'reasonMarginRest';
  if (entryKindOf(o)) return refused ? 'reasonEntryMarginRefused' : 'reasonEntryMargin';
  return refused ? 'reasonMarginRefused' : 'reasonMargin';
}

export function whyEnded(t: ReturnType<typeof venueOrdersCopy.useCopy>['t'], o: Ended): string {
  switch (whyKey(o)) {
    case 'position_closed':
      return t(o.reduceOnly ? 'reasonPositionClosed' : 'reasonPositionClosedBeside');
    case 'linked':
      return t('reasonLinked');
    case 'entry_ended':
      return t('reasonEntryEnded');
    case 'scheduled_cancel':
      return t('reasonScheduledCancel');
    case 'self_trade':
      return t('reasonSelfTrade');
    case 'margin':
      return t(shortOfMargin(o));
    case 'rejected':
      return t('reasonRejected', { failure: o.trigger?.failure ?? '' });
    case 'none':
      return t('reasonNotRecorded');
  }
}
