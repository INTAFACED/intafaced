import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { CustodyOpsDesk } from '@/components/custody-ops-desk';
import { loadCustodyOps } from '@/lib/custody-ops/server';

export default async function Page() {
  requireModulePage('custody-ops');
  const founder = await requireFounderPage();
  return <CustodyOpsDesk initial={await loadCustodyOps(founder)} userId={founder.session.userId} />;
}
