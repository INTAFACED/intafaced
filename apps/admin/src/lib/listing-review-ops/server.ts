import 'server-only';
import { MARKET_OPS_LISTING_REVIEW_LIST } from '@intafaced/contracts/market-procedures';
import { founderRecordCall, partFrom, type FounderCallContext, type PartLabels } from '@/lib/desk';
import { REVIEW_PAGE, REVIEW_STATES, type ListingReviewView, type ReviewState } from './model';

const MARKET: PartLabels = {
  service: 'svc-market',
  forbiddenMessage: 'svc-market did not accept your founder session for the listing review (it needs market:ops).',
};

/** Every review state's list as the signed-in founder, each read on its own, with the criteria from the first answer. */
export async function loadListingReview(ctx: FounderCallContext): Promise<ListingReviewView> {
  const reads = await Promise.all(
    REVIEW_STATES.map((state) => founderRecordCall(ctx, MARKET_OPS_LISTING_REVIEW_LIST, { state, limit: REVIEW_PAGE })),
  );
  const queues = Object.fromEntries(REVIEW_STATES.map((state, i) => [state, partFrom(reads[i]!, (d) => d.entries, MARKET)])) as Record<
    ReviewState,
    ListingReviewView['queues'][ReviewState]
  >;
  return { asOf: new Date().toISOString(), criteria: partFrom(reads[0]!, (d) => d.criteria, MARKET), queues };
}
