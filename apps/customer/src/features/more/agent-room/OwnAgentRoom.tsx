import { useState } from 'react';
import { Icon, Key, ToolsPage } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { AgentPage, type AgentSettingsPage } from './AgentPage';
import { agentPageCopy } from './agent-page-copy';
import { openedOnBuilder, opensOnBuilder } from './fresh-draft';
import { OwnAgentPage, useOwnAgentTitle } from './own-agent';

const PAGES: readonly AgentSettingsPage[] = ['Build', 'Limits', 'Rules', 'Test', 'Runs', 'Allowance', 'Identity'];
const askedPage = (): AgentSettingsPage | null => {
  const asked = typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('page');
  return PAGES.find((page) => page === asked) ?? null;
};

export function OwnAgentRoom({ id }: { id: string }) {
  const { t } = agentPageCopy.useCopy();
  const title = useOwnAgentTitle(id);
  const [settings, setSettings] = useState<AgentSettingsPage | null>(() => (opensOnBuilder(id) ? 'Build' : askedPage()));
  return (
    <AppScope label={title}>
      <ToolsPage label={title}>
        {settings === null ? (
          <AgentPage id={id} title={title} onPage={setSettings} />
        ) : (
          <>
            <div className="app-agentback">
              <Key
                variant="quiet"
                onClick={() => {
                  openedOnBuilder(id);
                  setSettings(null);
                }}
              >
                <Icon name="back" small />
                {t('allSettings', { name: title })}
              </Key>
              <h1 className="app-title">{title}</h1>
            </div>
            <OwnAgentPage key={`${id}:${settings}`} id={id} initial={settings} />
          </>
        )}
      </ToolsPage>
    </AppScope>
  );
}
