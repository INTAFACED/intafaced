import { useState } from 'react';
import { useApi } from '../session';
import { useResource } from '../../shared/resource';
import { Button, Select, Text } from '@intafaced/ui/lit';
import { DataTable, Field, Panel, Read } from './agent-room/parts';
import { Answer, toolWords, type Failed } from './AgentGuardrails';
import { agentGuardrailsCopy } from './agent-guardrails-copy';
import { agentReviewerCopy } from './agent-reviewer-copy';
import { type OwnAgent, type OwnAgentReviewCheck, type OwnAgentReviewer, type OwnAgentReviewRow } from '@intafaced/contracts/agents-own';
import {
  AGENTS_OWN_CATALOGUE,
  AGENTS_OWN_REVIEWER_GET,
  AGENTS_OWN_REVIEW_LIST,
  AGENTS_OWN_REVIEWER_SET,
  AGENTS_OWN_REVIEW_CHECK,
} from '@intafaced/contracts/agents-own-procedures';
import { localeDateTime } from '@intafaced/i18n/display';

const SHOWN = 50;

export function ReviewerPanel({ agent }: { agent: OwnAgent }) {
  const api = useApi();
  const { t } = agentReviewerCopy.useCopy();
  const setting = useResource((signal) => api.call(AGENTS_OWN_REVIEWER_GET, { id: agent.id }, { signal }), `own-reviewer:${agent.id}`);
  const decisions = useResource(
    (signal) => api.call(AGENTS_OWN_REVIEW_LIST, { id: agent.id, limit: SHOWN }, { signal }),
    `own-reviews:${agent.id}`,
  );
  return (
    <>
      <Panel title={t('title')} role="region" aria-label={t('title')}>
        <p className="lt-muted">{t('intro')}</p>
        <p>{t('valueAlwaysAsks')}</p>
        <Read resource={setting.resource} retry={setting.reload}>
          {(stored) => <ReviewerSwitch key={`${stored.on}:${stored.engine}:${stored.updatedAt}`} agent={agent} stored={stored} />}
        </Read>
        <Text as="h3" variant="label">
          {t('decisionsTitle')}
        </Text>
        <Read resource={decisions.resource} retry={decisions.reload}>
          {(rows) => <Decisions rows={rows} />}
        </Read>
      </Panel>
      <ReviewerCheck agent={agent} />
    </>
  );
}

function EngineNote({ engine }: { engine: OwnAgentReviewer['engine'] }) {
  const { t } = agentReviewerCopy.useCopy();
  if (engine === null) {
    return (
      <p role="note">
        <code lang="zxx">owner.decision</code> {t('ownerDecision')}
      </p>
    );
  }
  return <p role="note">{t(engine === 'test' ? 'engineTest' : 'engineLive')}</p>;
}

function ReviewerSwitch({ agent, stored }: { agent: OwnAgent; stored: OwnAgentReviewer }) {
  const api = useApi();
  const { t } = agentReviewerCopy.useCopy();
  const [current, setCurrent] = useState(stored);
  const [changed, setChanged] = useState(false);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    setChanged(false);
    setRefused(null);
    const res = await api.call(AGENTS_OWN_REVIEWER_SET, { id: agent.id, on: !current.on });
    setBusy(false);
    if (!res.ok) return setRefused(res);
    setCurrent(res.data);
    setChanged(true);
  }
  return (
    <>
      <EngineNote engine={current.engine} />
      <p>
        <Button
          tone="secondary"
          role="switch"
          aria-checked={current.on}
          aria-label={t('switchLabel')}
          disabled={busy}
          onClick={() => void toggle()}
        >
          {t(current.on ? 'on' : 'off')}
        </Button>{' '}
        {t('switchLabel')}
      </p>
      {changed ? <p role="status">{t(current.on ? 'turnedOn' : 'turnedOff')}</p> : null}
      {refused ? <Answer failed={refused} /> : null}
    </>
  );
}

function Decisions({ rows }: { rows: OwnAgentReviewRow[] }) {
  const { t } = agentReviewerCopy.useCopy();
  const tools = agentGuardrailsCopy.useCopy().t;
  if (!rows.length) return <p className="lt-muted">{t('decisionsEmpty')}</p>;
  return (
    <DataTable label={t('decisionsTitle')} headers={[t('colWhen'), t('colTool'), t('colDecision'), t('colReason'), t('colInput')]}>
      {rows.map((row) => (
        <tr key={row.id} data-review-id={row.id} data-request-id={row.requestId}>
          <td>{localeDateTime(new Date(row.createdAt))}</td>
          <td>{toolWords(tools, row.tool)}</td>
          <td>{t(`decision_${row.decision}`)}</td>
          <td>
            {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
            <code lang="zxx">{row.reasonCode}</code>
          </td>
          <td>
            <code lang="zxx" title={row.inputDigest}>
              {row.inputDigest.slice(0, 19)}
            </code>
          </td>
        </tr>
      ))}
    </DataTable>
  );
}

function ReviewerCheck({ agent }: { agent: OwnAgent }) {
  const api = useApi();
  const { t } = agentReviewerCopy.useCopy();
  const tools = agentGuardrailsCopy.useCopy().t;
  const catalogue = useResource((signal) => api.call(AGENTS_OWN_CATALOGUE, undefined, { signal }), 'own-catalogue');
  const [tool, setTool] = useState('');
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<OwnAgentReviewCheck | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  async function ask(name: string) {
    setBusy(true);
    setAnswer(null);
    setRefused(null);
    const res = await api.call(AGENTS_OWN_REVIEW_CHECK, { id: agent.id, tool: name, input: text ? { text } : {} });
    setBusy(false);
    if (!res.ok) return setRefused(res);
    setAnswer(res.data);
  }
  return (
    <Panel title={t('checkTitle')} role="region" aria-label={t('checkTitle')}>
      <p className="lt-muted">{t('checkIntro')}</p>
      <Read resource={catalogue.resource} retry={catalogue.reload}>
        {(offered) => {
          const chosen = tool || offered.tools[0]?.name || '';
          return (
            <>
              <Select
                label={t('checkTool')}
                value={chosen}
                onChange={(value) => {
                  setTool(value);
                  setAnswer(null);
                }}
                options={offered.tools.map((entry) => ({ value: entry.name, label: toolWords(tools, entry.name) }))}
              />
              <Field label={t('checkInput')} value={text} maxLength={4000} onChange={(event) => setText(event.target.value)} />
              <Button tone="primary" disabled={busy || !chosen} onClick={() => void ask(chosen)}>
                {t('checkButton')}
              </Button>
            </>
          );
        }}
      </Read>
      {answer ? (
        <p role="status" data-testid="review-check">
          {t('checkAnswer', { tool: toolWords(tools, answer.tool), decision: t(`decision_${answer.review.decision}`) })}{' '}
          {/* oxlint-disable-next-line garden/no-raw-code-on-screen -- printed raw before this rule landed; its fix is intafaced issue 14916 */}
          <code lang="zxx">{answer.review.reasonCode}</code>
        </p>
      ) : null}
      {refused ? <Answer failed={refused} /> : null}
    </Panel>
  );
}
