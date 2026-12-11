import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { OpsDesk } from '@/components/ops-desk';
import { DESKS } from '@/lib/ops-desk/catalog';
import { loadDesk } from '@/lib/ops-desk/server';

export default async function Page() {
  requireModulePage('academy-ops');
  const founder = await requireFounderPage();
  return <OpsDesk spec={DESKS.academy} initial={await loadDesk(founder, 'academy')} userId={founder.session.userId} />;
}
