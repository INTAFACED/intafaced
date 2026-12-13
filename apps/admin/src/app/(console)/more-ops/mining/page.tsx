import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { OpsDesk } from '@/components/ops-desk';
import { MINING_DESK } from '@/lib/ops-desk/catalog';
import { loadDesk } from '@/lib/ops-desk/server';

export default async function Page() {
  requireModulePage('more-ops');
  const founder = await requireFounderPage();
  return <OpsDesk spec={MINING_DESK} initial={await loadDesk(founder, 'more', new Date(), ['mining'])} userId={founder.session.userId} />;
}
