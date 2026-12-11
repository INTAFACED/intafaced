import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { QuantLibraryDesk } from '@/components/quant-library-desk';
import { loadLibraryDesk } from '@/lib/quant-library-ops/server';
import { ListingReviewDesk } from '@/components/listing-review-desk';
import { loadListingReview } from '@/lib/listing-review-ops/server';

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
