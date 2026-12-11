/** Browser hop for the founders' listing review desk (J-more-catalogue-04). Same-origin BFF only; it only reads. */
import { isRecord } from '@intafaced/contracts/guards';
import { marketListingReviewEntrySchema, type MarketListingReviewEntry } from '@intafaced/contracts/market-procedures';
import type { Part } from '@/lib/part';
import { REVIEW_STATES, type ListingReviewView, type ReviewState } from './model';

const ENDPOINT = '/api/more-ops/listing-review';

/** One part of the read, checked: an answer by `data`, a failure by its own fields; anything else is no read. */
function readPart<T>(raw: unknown, data: (value: unknown) => T | undefined): Part<T> | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === 'ok') {
    const value = data(raw.data);
    return value === undefined ? null : { kind: 'ok', data: value };
  }
  if (raw.kind !== 'failed' || typeof raw.message !== 'string' || typeof raw.notBuilt !== 'boolean' || typeof raw.forbidden !== 'boolean')
    return null;
  return {
    kind: 'failed',
    message: raw.message,
    code: typeof raw.code === 'string' ? raw.code : null,
    notBuilt: raw.notBuilt,
    forbidden: raw.forbidden,
  };
}

const criteriaOf = (value: unknown): readonly string[] | null | undefined =>
  value === null ? null : Array.isArray(value) && value.every((v) => typeof v === 'string') ? (value as string[]) : undefined;

function entriesOf(value: unknown): readonly MarketListingReviewEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: MarketListingReviewEntry[] = [];
  for (const row of value) {
    const read = marketListingReviewEntrySchema.safeParse(row);
    if (!read.success) return undefined;
    out.push(read.data);
  }
  return out;
}

/** The desk's read, checked against the contract; anything else is no read rather than a guess. */
export function readListingReview(raw: unknown): ListingReviewView | null {
  if (!isRecord(raw) || typeof raw.asOf !== 'string' || !isRecord(raw.queues)) return null;
  const criteria = readPart(raw.criteria, criteriaOf);
  if (!criteria) return null;
  const queues: Partial<Record<ReviewState, Part<readonly MarketListingReviewEntry[]>>> = {};
  for (const state of REVIEW_STATES) {
    const part = readPart(raw.queues[state], entriesOf);
    if (!part) return null;
    queues[state] = part;
  }
  return { asOf: raw.asOf, criteria, queues: queues as ListingReviewView['queues'] };
}

export async function fetchListingReview(): Promise<ListingReviewView | null> {
  try {
    const res = await fetch(ENDPOINT, { cache: 'no-store', credentials: 'same-origin' });
    if (!res.ok) return null;
    return readListingReview(await res.json());
  } catch {
    return null;
  }
}
