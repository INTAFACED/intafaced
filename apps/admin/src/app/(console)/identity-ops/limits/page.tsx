import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { LimitRequestsDesk } from '@/components/limit-requests-desk';
import { RateTiersDesk } from '@/components/rate-tiers-desk';
import { loadLimitDesk } from '@/lib/identity-ops/limits-server';
import { loadRateTiers } from '@/lib/identity-ops/rate-tiers-server';

/**
 * API limits. Requests for a higher API rate limit (DV-limits-03, J-developer-06 #6, J-developer-18 #3): waiting
 * requests first, each granted in full, in part or refused, and the audit entry each decision wrote. Then the platform's
 * rate-limit tiers, the cost per route and how the edge counts, with a form that sets one tier and the tier audit
 * (DV-limits-01, J-developer-18 #1 #2). svc-identity's and svc-edge's own answers.
 */
export default async function Page() {
  requireModulePage('identity-ops');
  const founder = await requireFounderPage();
  const [desk, tiers] = await Promise.all([loadLimitDesk(founder), loadRateTiers(founder)]);
  return (
    <>
      <LimitRequestsDesk initial={desk} />
      <RateTiersDesk initial={tiers} />
    </>
  );
}
