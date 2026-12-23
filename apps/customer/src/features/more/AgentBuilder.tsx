import { useRef, useState, type ComponentProps } from 'react';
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
import { useProduct } from '../../shared/product';
import { NewAgentDesk } from './agents-room/AgentFlowDesk';
import { useAssistantDraft } from './agents-room/assistant-draft';

export { OwnAgentPage, Refusal, ownAgentId } from './agent-room/own-agent';

function Answer({ failed }: { failed: Failed }) {
  const code = refusalCode(failed);
  return code ? <Refusal code={code} /> : <Failure result={failed} />;
}

function NewAgentDesktop(props: Omit<ComponentProps<typeof NewAgentDesk>, 'assistant'>) {
  const assistant = useAssistantDraft();
  return <NewAgentDesk {...props} assistant={assistant} />;
}

export function NewAgent() {
  const api = useApi();
  const { t } = agentBuilderCopy.useCopy();
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const desktop = useProduct() === 'desktop';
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
      <NewAgentDesktop
        catalogue={catalogue.resource.status === 'ready' ? catalogue.resource.data : null}
        catalogueFailed={catalogue.resource.status === 'failed' ? catalogue.resource.failure : null}
        retry={catalogue.reload}
        refused={refused}
        busy={busy}
        onStart={(template) => void start(template)}
      />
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
