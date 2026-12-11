import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { CampaignsPayouts, type PayoutsInitial } from '@/components/campaigns-payouts';
import { loadDistributionPlan, loadPayoutBoard } from '@/lib/campaigns-ops/payouts-server';

const campaignIdOf = (raw: string | string[] | undefined) => (typeof raw === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(raw) ? raw : null);

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ campaign?: string | string[]; plan?: string | string[] }>;
}) {
  requireModulePage('more-ops');
  const founder = await requireFounderPage();
  const params = await searchParams;
  const campaign = campaignIdOf(params.campaign);
  const plan = campaignIdOf(params.plan);
  const initial: PayoutsInitial = {
    campaign,
    board: (await loadPayoutBoard(founder, campaign ? { campaignId: campaign } : {})).reply,
    plan,
    planAnswer: plan ? (await loadDistributionPlan(founder, { campaignId: plan })).reply : null,
  };
  return <CampaignsPayouts key={`${campaign ?? 'all'}:${plan ?? 'none'}`} initial={initial} />;
}
