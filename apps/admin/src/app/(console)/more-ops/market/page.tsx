import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { QuantLibraryDesk } from '@/components/quant-library-desk';
import { loadLibraryDesk } from '@/lib/quant-library-ops/server';
import { ListingReviewDesk } from '@/components/listing-review-desk';
import { loadListingReview } from '@/lib/listing-review-ops/server';

/**
 * The market desk: the strategy library (J-algo-dev-10: the review queue, hide, unhide, remove and disputes, from svc-quant),
 * and the founders' listing review (J-more-catalogue-04: submitted listings approved or rejected by two founders, and
 * approved ones taken down, from svc-market).
 */
export default async function Page() {
  requireModulePage('more-ops');
  const founder = await requireFounderPage();
  const [library, review] = await Promise.all([loadLibraryDesk(founder), loadListingReview(founder)]);
  return (
    <>
      <QuantLibraryDesk initial={library} />
      <ListingReviewDesk initial={review} userId={founder.session.userId} />
    </>
  );
}
