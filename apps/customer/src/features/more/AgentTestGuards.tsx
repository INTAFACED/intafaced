import { useState } from 'react';
import { useApi } from '../session';
import type { ApiResult } from '../../shared/api';
import { Button, Text } from '@intafaced/ui/lit';
import { Failure } from './agent-room/parts';
import { agentTestRunsCopy, hasTestRunsWords } from './agent-test-runs-copy';
import { type OwnAgentTestRun } from '@intafaced/contracts/agents-own';
import { AGENTS_OWN_TEST_APPROVE } from '@intafaced/contracts/agents-own-procedures';

type EngineRun = Extract<OwnAgentTestRun, { kind: 'engine_run' }>;
type Failed = Extract<ApiResult<unknown>, { ok: false }>;

function CodeAlert({ code }: { code: string }) {
  const { t } = agentTestRunsCopy.useCopy();
  const key = `code_${code.replaceAll('.', '_')}`;
  return (
    <p role="alert">
      {hasTestRunsWords(key) ? t(key) : t('code_other')} <code lang="zxx">{code}</code>
    </p>
  );
}

const coded = (failed: Failed): string | null =>
  failed.reason !== 'unreachable' && /^agents\.[a-z_.]+$/.test(failed.message) ? failed.message : null;

export const replyShown = (run: EngineRun): boolean => run.guard.outcome !== 'blocked';

export function GuardOutcome({ agentId, run, onDecided }: { agentId: string; run: EngineRun; onDecided: (run: EngineRun) => void }) {
  const api = useApi();
  const { t } = agentTestRunsCopy.useCopy();
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<Failed | null>(null);
  const { guard } = run;

  async function approve() {
    if (!guard.approval) return;
    setBusy(true);
    setRefused(null);
    const res = await api.call(AGENTS_OWN_TEST_APPROVE, { id: agentId, runId: run.id, payload: guard.approval });
    setBusy(false);
    if (!res.ok) return setRefused(res);
    if (res.data.kind === 'engine_run') onDecided(res.data);
  }

  const refusedCode = refused ? coded(refused) : null;
  return (
    <>
      {run.content !== null && guard.content ? (
        <section role="region" aria-label={t('contentTitle')}>
          <Text as="h4" variant="label">
            {t('contentTitle')} · <strong data-testid="content-trust">{t(`trust_${guard.content.trust}`)}</strong>
          </Text>
          <p className="lt-muted">{t('contentNote')}</p>
          <blockquote data-testid="content-text" lang="und">
            {run.content}
          </blockquote>
        </section>
      ) : null}
      {guard.approval ? (
        <section role="region" aria-label={t('approvalTitle')}>
          <Text as="h4" variant="label">
            {t('approvalTitle')}
          </Text>
          <dl>
            <dt>{t('approvalAmount')}</dt>
            <dd data-testid="approval-amount">
              {guard.approval.amount} {guard.approval.assetId}
            </dd>
            <dt>{t('approvalDestination')}</dt>
            <dd data-testid="approval-destination" lang="und">
              {guard.approval.destination}
            </dd>
          </dl>
          <p>{t('approvalOnly')}</p>
          {guard.outcome === 'awaiting_approval' ? (
            <Button tone="primary" disabled={busy} onClick={() => void approve()}>
              {t('approve')}
            </Button>
          ) : null}
          {guard.outcome === 'approved' ? <p data-testid="approval-decided">{t('approvedNote')}</p> : null}
        </section>
      ) : null}
      {guard.code ? (
        <CodeAlert code={guard.code} />
      ) : refused ? (
        refusedCode ? (
          <CodeAlert code={refusedCode} />
        ) : (
          <Failure result={refused} />
        )
      ) : null}
    </>
  );
}
