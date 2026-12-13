import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { OpsDesk } from '@/components/ops-desk';
import { academySectionDesk } from '@/lib/ops-desk/catalog';
import { loadDesk } from '@/lib/ops-desk/server';

export default async function Page() {
  requireModulePage('academy-ops');
  const founder = await requireFounderPage();
  return (
    <OpsDesk
      spec={academySectionDesk('certificates')}
      initial={await loadDesk(founder, 'academy', new Date(), ['certificates'])}
      userId={founder.session.userId}
    />
  );
}
