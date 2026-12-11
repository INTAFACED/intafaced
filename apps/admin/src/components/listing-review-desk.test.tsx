import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MarketListingReviewEntry } from '@intafaced/contracts/market-procedures';
import { readListingReview } from '@/lib/listing-review-ops/browser';
import type { ListingReviewView } from '@/lib/listing-review-ops/model';
import { ListingReviewDesk } from './listing-review-desk';

// J-more-catalogue-04 on the console: the founders' listing review as the served HTML a founder reads, in each state the
// owner's criteria can be in. svc-market decides every listing; this page shows its answer and asks for a two-founder
// request, never deciding anything itself.

const FOUNDER = '44444444-4444-4444-8444-444444444444';
const OTHER = '55555555-5555-4555-8555-555555555555';
const entry = (over: Partial<MarketListingReviewEntry> = {}): MarketListingReviewEntry => ({
  listingId: '11111111-1111-4111-8111-111111111111',
  title: 'TEST grid strategy',
  description: 'TEST every figure is a historical simulation.',
  offerType: 'subscription',
  assetId: 'USDT' as MarketListingReviewEntry['assetId'],
  price: '10',
  periodSeconds: 2_592_000,
  status: 'in_review',
  state: 'in_review',
  round: 1,
  seller: { vendorId: '22222222-2222-4222-8222-222222222222', userId: '33333333-3333-4333-8333-333333333333', displayName: 'TEST seller' },
  submittedAt: '2026-12-11T10:00:00.000Z',
  audit: [],
  ...over,
});
const ok = <T,>(data: T) => ({ kind: 'ok' as const, data });
const view = (criteria: readonly string[] | null, queues: Partial<ListingReviewView['queues']> = {}): ListingReviewView => ({
  asOf: '2026-12-11T12:00:00.000Z',
  criteria: ok(criteria),
  queues: { in_review: ok([entry()]), approved: ok([]), rejected: ok([]), taken_down: ok([]), ...queues },
});
const render = (v: ListingReviewView) => renderToStaticMarkup(<ListingReviewDesk initial={v} userId={FOUNDER} />);

describe('the founders listing review desk (J-more-catalogue-04)', () => {
  it('J-more-catalogue-04 #1 shows each applied listing with its seller and terms beside the owner criteria', () => {
    const html = render(view(['TEST no claim of a guaranteed return', 'TEST every figure is labelled simulated']));
    expect(html).toContain('data-testid="listing-review-criteria" data-set="true"');
    expect(html).toContain('<li>TEST no claim of a guaranteed return</li>');
    expect(html).not.toContain('listing-review-waiting');
    const card = html.slice(html.indexOf('data-testid="listing-review-entry"'));
    expect(card).toContain('TEST grid strategy');
    expect(card).toContain('<dd data-testid="listing-review-seller">TEST seller</dd>');
    expect(card).toContain('<dd data-testid="listing-review-price">10 USDT</dd>');
    expect(card).toContain('<dd data-testid="listing-review-period">Every 30 days</dd>');
    expect(card).toContain('<dd data-testid="listing-review-state">Waiting for review</dd>');
    expect(card).toContain('Ask a second founder to approve: approve this listing');
    expect(card).toContain('Ask a second founder to approve: reject this listing');
    expect(card).not.toContain('control-blocked');
  });

  it('J-more-catalogue-04 #1 with the criteria blank the queue is shown waiting and no decision is offered', () => {
    const html = render(view(null));
    expect(html).toContain('data-testid="listing-review-criteria" data-set="false"');
    expect(html).toContain('data-testid="listing-review-waiting"');
    expect(html).toContain('The queue is waiting: the review criteria are not set');
    // The waiting listings are still listed, with their seller and terms.
    expect(html).toContain('TEST grid strategy');
    expect(html).toContain('data-testid="listing-review-actions" data-waiting="true"');
    expect(html).toContain('data-testid="control-blocked"');
    expect(html).toContain('The owner has not set the listing review criteria, so no listing can be decided: the queue waits.');
  });

  it('J-more-catalogue-04 #5 a taken-down listing shows its decisions and the takedown reason in its audit, and offers nothing', () => {
    const down = entry({
      status: 'taken_down',
      state: 'taken_down',
      audit: [
        {
          action: 'approved',
          round: 1,
          reason: 'TEST meets both criteria',
          actorId: FOUNDER,
          approverId: OTHER,
          at: '2026-12-11T11:00:00.000Z',
        },
        {
          action: 'taken_down',
          round: null,
          reason: 'TEST changed after approval',
          actorId: OTHER,
          approverId: null,
          at: '2026-12-11T11:30:00.000Z',
        },
      ],
    });
    const html = render(view(['TEST criterion'], { in_review: ok([]), taken_down: ok([down]) }));
    const card = html.slice(html.indexOf('data-state="taken_down"'));
    expect(card).toContain(`data-action="approved" data-actor="${FOUNDER}"`);
    expect(card).toContain(`data-action="taken_down" data-actor="${OTHER}"`);
    expect(card).toContain('Reason: TEST changed after approval');
    expect(card).not.toContain('listing-review-actions');
    expect(card).not.toContain('listing-review-takedown');
  });

  // Catches: an approved card that loses its takedown desk, or a failed list drawn as empty: both render fine and type-check,
  // and no other test reads this page's served HTML.
  it('an approved listing on sale offers a takedown; a failed read says so with its code', () => {
    const approved = entry({ status: 'active', state: 'approved' });
    const html = render({
      ...view(['TEST criterion'], { in_review: ok([]), approved: ok([approved]) }),
      queues: {
        in_review: ok([]),
        approved: ok([approved]),
        rejected: { kind: 'failed', message: 'svc-market did not answer.', code: 'market.down', notBuilt: false, forbidden: false },
        taken_down: ok([]),
      },
    });
    expect(html).toContain('data-testid="listing-review-takedown"');
    expect(html).toContain('Ask a second founder to approve the takedown');
    expect(html).toContain('Code: market.down');
  });

  // Catches: the browser accepting a reply off the contract (criteria not a list, a row missing fields, a state missing) on
  // refresh: the route's JSON is untyped at this hop, so types and the server's record check never see it.
  it('reads back only what the contract allows', () => {
    const raw = JSON.parse(JSON.stringify(view(null)));
    expect(readListingReview(raw)).toEqual(view(null));
    expect(readListingReview({ ...raw, criteria: { kind: 'ok', data: 'TEST' } })).toBeNull();
    expect(readListingReview({ ...raw, queues: { ...raw.queues, approved: { kind: 'ok', data: [{ listingId: 'x' }] } } })).toBeNull();
    expect(readListingReview({ ...raw, queues: { ...raw.queues, taken_down: undefined } })).toBeNull();
  });
});
