import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { CampaignsWavesDesk } from '@/components/campaigns-waves-desk';
import { loadWaves } from '@/lib/campaigns-ops/waves-server';

export default async function Page() {
  requireModulePage('more-ops');
  const founder = await requireFounderPage();
  return <CampaignsWavesDesk initial={await loadWaves(founder)} userId={founder.session.userId} />;
}
