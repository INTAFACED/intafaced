import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { OpsDesk } from '@/components/ops-desk';
import { DESKS } from '@/lib/ops-desk/catalog';
import { loadDesk } from '@/lib/ops-desk/server';

export default async function Page() {
  requireModulePage('bank-ops');
  const founder = await requireFounderPage();
  return <OpsDesk spec={DESKS.bank} initial={await loadDesk(founder, 'bank')} userId={founder.session.userId} />;
}
