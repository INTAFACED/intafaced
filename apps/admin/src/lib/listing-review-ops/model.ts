import {
  LISTING_REVIEW_QUEUE_STATES,
  type ListingReviewQueueState,
  type MarketListingReviewEntry,
} from '@intafaced/contracts/market-procedures';
import type { Part } from '@/lib/part';

/**
 * The founders' listing review desk on the market desk (MC-market-03, J-more-catalogue-04). Pure, so the server, the route
 * and the browser share one shape. svc-market holds every listing and decision; this console reads them and asks for a
 * two-founder decision through the more-ops desk's request flow (`market.listing.review`, `market.listing.takedown`).
 */

export const REVIEW_STATES = LISTING_REVIEW_QUEUE_STATES;
export type ReviewState = ListingReviewQueueState;

/** How many listings each state's list asks svc-market for. A full list says more may exist; it never says there are none. */
export const REVIEW_PAGE = 50;

export interface ListingReviewView {
  readonly asOf: string;
  /** The owner's review criteria as svc-market holds them: null is the owner's blank setting, so the queue waits. */
  readonly criteria: Part<readonly string[] | null>;
  readonly queues: Readonly<Record<ReviewState, Part<readonly MarketListingReviewEntry[]>>>;
}

export const STATE_TITLES: Readonly<Record<ReviewState, string>> = {
  in_review: 'Waiting for review',
  approved: 'Approved and on sale',
  rejected: 'Rejected',
  taken_down: 'Taken down',
};

export const STATE_WORDS: Readonly<Record<ReviewState, string>> = {
  in_review: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Rejected',
  taken_down: 'Taken down',
};

export const STATE_EMPTY: Readonly<Record<ReviewState, string>> = {
  in_review: 'No listing is waiting for review.',
  approved: 'No listing approved through the review is on sale.',
  rejected: 'No listing has been rejected in the review.',
  taken_down: 'No reviewed listing has been taken down.',
};

export const AUDIT_WORDS = { approved: 'Approved', rejected: 'Rejected', taken_down: 'Taken down' } as const;

/** A subscription's period in whole days when it is whole days, else in seconds; the number is svc-market's. */
export function periodWords(periodSeconds: number | null): string {
  if (periodSeconds === null) return 'One-time purchase';
  return periodSeconds % 86_400 === 0 ? `Every ${periodSeconds / 86_400} days` : `Every ${periodSeconds} seconds`;
}
