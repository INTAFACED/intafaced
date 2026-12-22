import { useRef, useState } from 'react';
import { openOnBuilder } from './agent-room/fresh-draft';
import { Button } from '@intafaced/ui/lit';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { useApi } from '../session';
import { useResource } from '../../shared/resource';
import { navigate } from '../../app/location';
import { agentBuilderCopy } from './agent-builder-copy';
import { AGENTS_OWN_CATALOGUE, AGENTS_OWN_CREATE } from '@intafaced/contracts/agents-own-procedures';
import { AssistantPanel } from './AgentIdentity';
import { Refusal, refusalCode, type Failed } from './agent-room/own-agent';
import { Failure, Panel, Read } from './agent-room/parts';
import { Pane, PaneRow, Workspace, useAppProduct } from '@intafaced/ui/app';
import { agentsDeskCopy } from './agents-room/agents-desk-copy';
import { AgentRights } from './agents-room/AgentsDesk';
import '@intafaced/ui/app/rooms/agents.css';

export { OwnAgentPage, Refusal, ownAgentId } from './agent-room/own-agent';

function Answer({ failed }: { failed: Failed }) {
  const code = refusalCode(failed);
  return code ? <Refusal code={code} /> : <Failure result={failed} />;
}

export function NewAgent() {
  const api = useApi();
  const { t } = agentBuilderCopy.useCopy();
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const desktop = useAppProduct() === 'desktop';
  const desk = agentsDeskCopy.useCopy();
  const catalogue = useResource((signal) => api.call(AGENTS_OWN_CATALOGUE, undefined, { signal }), 'own-catalogue');
  const visit = useRef(`picker:${crypto.randomUUID()}`);
  async function start(template: string) {
    setBusy(true);
    setRefused(null);
    const res = await api.call(AGENTS_OWN_CREATE, { template, createKey: `${visit.current}:${template}` });
    setBusy(false);
    if (res.ok) {
      openOnBuilder(res.data.id);
      navigate(`/agents/${res.data.id}`, true);
    } else setRefused(res);
  }
  const templates = (
    <Panel title={t('templatesTitle')} role="region" aria-label={t('templatesTitle')}>
      <p className="lt-muted">{t('templatesIntro')}</p>
      <div className="lt-actions">
        {catalogue.resource.status === 'ready' &&
        catalogue.resource.data.templates.some((template) => template.id === 'service-starter') ? (
          <Button tone="primary" disabled={busy} onClick={() => void start('service-starter')}>
            {t('useServiceStarter')}
          </Button>
        ) : null}
        <Button tone="secondary" disabled={busy} onClick={() => void start('blank')}>
          {t('startBlank')}
        </Button>
      </div>
      {catalogue.resource.status === 'failed' ? (
        <Read resource={catalogue.resource} retry={catalogue.reload}>
          {() => null}
        </Read>
      ) : null}
      {refused ? <Answer failed={refused} /> : null}
    </Panel>
  );
  if (desktop)
    return (
      <Workspace scroll label={t('newAgent')} sideLabel={desk.t('rightsTitle')} side={<AgentRights />}>
        <Pane level={1} title={t('newAgent')} sub={<span>{t('templatesIntro')}</span>} />
        <PaneRow cols="minmax(0,1fr) minmax(0,1.3fr)">
          <div className="ag-flow">{templates}</div>
          <div className="ag-flow">
            <AssistantPanel />
          </div>
        </PaneRow>
      </Workspace>
    );
  return (
    <FlowTemplate
      title={t('newAgent')}
      state={{ kind: 'ready' }}
      step={
        <div className="lt-stack">
          {templates}
          <AssistantPanel />
        </div>
      }
    />
  );
}
