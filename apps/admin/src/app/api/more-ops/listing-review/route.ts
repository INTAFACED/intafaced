import { adminBffSession } from '@/lib/admin-bff-gate';
import { moduleDisabledResponse } from '@/lib/modules';
import { loadListingReview } from '@/lib/listing-review-ops/server';

/**
 * The founders' listing review desk on the market desk (J-more-catalogue-04), read only: GET returns every review state's
 * list from svc-market (`ops.listingReview.list`, market:ops) with the owner's criteria. Decisions do not go through here:
 * they are two-founder requests on the more-ops desk (`/api/more-ops`, `market.listing.review` and `market.listing.takedown`).
 */

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const disabled = moduleDisabledResponse('more-ops');
  if (disabled) return disabled;
  const session = await adminBffSession(request);
  if (session instanceof Response) return session;
  return Response.json(await loadListingReview(session), { headers: { 'cache-control': 'no-store' } });
}
