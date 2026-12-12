import { useState } from 'react';
import { Icon, Key, ToolsPage } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { t as copyText } from '../copy';
import { AgentSectionTabs, AgentsSections, type AgentTab } from '../Agents';
import { agentsHomeCopy } from './agents-home-copy';

export function AgentsRoom({ paper = false }: { paper?: boolean }) {
  const { t } = agentsHomeCopy.useCopy();
  const [tab, setTab] = useState<AgentTab>('Catalogue');
  const title = copyText('moreroutes.agents');
  return (
    <AppScope label={title}>
      <ToolsPage label={title}>
        {tab === 'Catalogue' ? null : (
          <>
            <div className="app-agentback">
              <Key variant="quiet" onClick={() => setTab('Catalogue')}>
                <Icon name="back" small />
                {t('back')}
              </Key>
              <h1 className="app-title">{title}</h1>
            </div>
            <AgentSectionTabs tab={tab} onTab={setTab} />
          </>
        )}
        <AgentsSections paper={paper} tab={tab} onTab={setTab} />
      </ToolsPage>
    </AppScope>
  );
}
