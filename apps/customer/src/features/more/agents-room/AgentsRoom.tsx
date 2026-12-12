import { useState } from 'react';
import { Key, ToolsPage } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { agentBuilderCopy } from '../agent-builder-copy';
import { agentConnectCopy } from '../agent-connect-copy';
import { t as copyText } from '../copy';
import { AgentSectionTabs, AgentsSections, type AgentTab } from '../Agents';

export function AgentsRoom({ paper = false }: { paper?: boolean }) {
  const [tab, setTab] = useState<AgentTab>('Catalogue');
  const title = copyText('moreroutes.agents');
  return (
    <AppScope label={title}>
      <ToolsPage label={title}>
        <div className="app-pagehead app-agentshead">
          <h1 className="app-title">{title}</h1>
          <p className="app-label app-t2">{copyText('moreroutes.permissions.bounded.engine.sessions.and.your.activity')}</p>
          <div className="app-agentkeys">
            <Key variant="lime" href="/agents/new">
              {agentBuilderCopy.t('newAgent')}
            </Key>
            <Key variant="grey" href="/agents/connect">
              <agentConnectCopy.Copy k="title" />
            </Key>
          </div>
        </div>
        <AgentSectionTabs tab={tab} onTab={setTab} />
        <AgentsSections paper={paper} tab={tab} onTab={setTab} />
      </ToolsPage>
    </AppScope>
  );
}
