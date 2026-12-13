import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { CampaignBuilder } from '@/components/campaigns-builder';
import { loadCampaignDetail, loadPlatformTimeZone } from '@/lib/campaigns-ops/builder-server';

export default async function Page({ searchParams }: { searchParams: Promise<{ id?: string | string[] }> }) {
  requireModulePage('more-ops');
  const founder = await requireFounderPage();
  const raw = (await searchParams).id;
  const id = typeof raw === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(raw) ? raw : null;
  const initial = id ? await loadCampaignDetail(founder, id) : null;
  const platformTimeZone = initial ? initial.platformTimeZone : await loadPlatformTimeZone(founder);
  return <CampaignBuilder key={id ?? 'new'} initial={initial} platformTimeZone={platformTimeZone} me={founder.session.userId} />;
}
