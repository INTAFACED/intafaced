import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { OpsDesk } from '@/components/ops-desk';
import { DESKS } from '@/lib/ops-desk/catalog';
import { loadDesk } from '@/lib/ops-desk/server';

export default async function Page() {
  requireModulePage('p2p-ops');
  const founder = await requireFounderPage();
  return <OpsDesk spec={DESKS.p2p} initial={await loadDesk(founder, 'p2p')} userId={founder.session.userId} />;
}
