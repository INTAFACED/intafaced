import type { VenueEndReason } from '@intafaced/venue-contracts';
import { parseAmount } from '../../../shared/money';
import type { VenueOrder } from '../venue-api';
import { entryKindOf } from '../venue/waiting-entry';
import type { venueOrdersCopy } from './venue-orders-copy';

type Ended = Pick<VenueOrder, 'status' | 'cancelReason' | 'filled' | 'reduceOnly' | 'origin' | 'trigger'>;
type T = ReturnType<typeof venueOrdersCopy.useCopy>['t'];
export type WhyKey = VenueEndReason | 'rejected' | 'none';

/** The venue says only that margin was short. What the order was, how it ended and what it filled say the rest. */
function shortOfMargin(o: Ended) {
  const refused = o.status === 'rejected';
  if (o.reduceOnly) return refused ? 'reasonClosingMarginRefused' : 'reasonClosingMargin';
  if (parseAmount(o.filled) > 0n) return 'reasonMarginRest';
  if (entryKindOf(o)) return refused ? 'reasonEntryMarginRefused' : 'reasonEntryMargin';
  return refused ? 'reasonMarginRefused' : 'reasonMargin';
}

const SENTENCES = {
  position_closed: (o) => (o.reduceOnly ? 'reasonPositionClosed' : 'reasonPositionClosedBeside'),
  linked: () => 'reasonLinked',
  entry_ended: () => 'reasonEntryEnded',
  scheduled_cancel: () => 'reasonScheduledCancel',
  self_trade: () => 'reasonSelfTrade',
  margin: shortOfMargin,
  reduce_only: (o) => (o.status === 'rejected' ? 'reasonReduceOnlyRefused' : 'reasonReduceOnly'),
  sibling_filled: () => 'reasonSiblingFilled',
  liquidated: () => 'reasonLiquidated',
  delisted: () => 'reasonDelisted',
  open_interest_cap: (o) => (o.status === 'rejected' ? 'reasonOpenInterestCapRefused' : 'reasonOpenInterestCap'),
  no_liquidity: () => 'reasonNoLiquidity',
  post_only: () => 'reasonPostOnly',
  price_step: () => 'reasonPriceStep',
  below_minimum: () => 'reasonBelowMinimum',
  trigger_price: () => 'reasonTriggerPrice',
  spot_balance: () => 'reasonSpotBalance',
  far_from_oracle: () => 'reasonFarFromOracle',
  position_limit: () => 'reasonPositionLimit',
} as const satisfies Record<VenueEndReason, (o: Ended) => Parameters<T>[0]>;

const isKnown = (reason: string): reason is VenueEndReason => Object.hasOwn(SENTENCES, reason);

export function whyKey(o: Ended): WhyKey {
  if (o.cancelReason && isKnown(o.cancelReason)) return o.cancelReason;
  return o.status === 'rejected' && o.trigger?.failure ? 'rejected' : 'none';
}

export function whyEnded(t: T, o: Ended): string {
  const key = whyKey(o);
  if (key === 'none') return t('reasonNotRecorded');
  if (key === 'rejected') return t('reasonRejected', { failure: o.trigger?.failure ?? '' });
  return t(SENTENCES[key](o));
}
