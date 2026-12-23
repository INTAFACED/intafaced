import { ChipGroup } from '@intafaced/ui/app';
import { agentsCatalogueCopy } from '../agents-catalogue-copy';
import { agentsReviewCopy } from '../agents-review-copy';
import { t as copyText } from '../copy';

export type AgentTab = 'Catalogue' | 'Sessions' | 'Activity' | 'Dashboard' | 'Usage' | 'Coach' | 'On-chain access' | 'Product boundaries';

const TABS: readonly AgentTab[] = ['Sessions', 'Activity', 'Dashboard', 'Usage', 'Coach', 'On-chain access', 'Product boundaries'];

export function AgentSectionTabs({ tab, onTab }: { tab: AgentTab; onTab: (tab: AgentTab) => void }) {
  const labels: Readonly<Record<AgentTab, string>> = {
    Catalogue: agentsCatalogueCopy.t('tabCatalogue'),
    Sessions: copyText('agents.sessions'),
    Activity: copyText('agents.activity'),
    Dashboard: agentsReviewCopy.t('tabDashboard'),
    Usage: agentsReviewCopy.t('tabUsage'),
    Coach: copyText('agents.coach'),
    'On-chain access': agentsCatalogueCopy.t('onChain'),
    'Product boundaries': copyText('agents.product.boundaries'),
  };
  return (
    <ChipGroup<AgentTab>
      options={TABS.map((id) => ({ id, label: labels[id] }))}
      chosen={tab}
      onChoose={onTab}
      label={copyText('agents.agent.sections')}
      scroll
    />
  );
}
