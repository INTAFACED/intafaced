import { deskGet, deskPost } from '@/lib/ops-desk/route';

/**
 * More-modules ops desk. GET reads agents, quant and market as the signed-in founder. POST runs one step of a
 * two-founder request to approve, reject or suspend a market vendor (svc-market `vet`: market:ops, a second factor and
 * an identity approval a different founder signed), or to take down one listing (svc-market `ops.takedownListing`, same rules), or to approve or reject one listing in the founders' listing review (svc-market `ops.listingReview.decide`, same rules), or to record one venue cost note (svc-ops `recordVenueCost`: admin:write, a second factor and an approval a different founder signed), or to set or clear one asset's minimum buffer on the capital monitor (svc-ops `capital.setThreshold`, the same rules).
 */

export const dynamic = 'force-dynamic';

export const GET = (request: Request) => deskGet(request, 'more');
export const POST = (request: Request) =>
  deskPost(request, 'more', [
    'market.vendor.vet',
    'market.listing.takedown',
    'market.listing.review',
    'ops.venue_cost.record',
    'ops.capital.threshold.set',
  ]);
