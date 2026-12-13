import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { LimitRequestsDesk } from '@/components/limit-requests-desk';
import { loadLimitDesk } from '@/lib/identity-ops/limits-server';

export default async function Page() {
  requireModulePage('identity-ops');
  const founder = await requireFounderPage();
  return <LimitRequestsDesk initial={await loadLimitDesk(founder)} />;
}
