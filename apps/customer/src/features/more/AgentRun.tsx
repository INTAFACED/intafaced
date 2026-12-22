import { useState } from 'react';
import { type SessionRun } from '@intafaced/contracts/agents-runs';
import { Button } from '@intafaced/ui/lit';
import { CheckField, SelectField, TextField } from '@intafaced/ui/lit/templates';
import { useApi } from '../session';
import { agentRunCopy } from './agent-run-copy';
import { agentRefusal } from './AgentsCatalogue';
import { RefusalReference } from '../../shared/refusal-reference';
import { AGENTS_RUN_BACKGROUND_START } from '@intafaced/contracts/agents-run-procedures';

export type AgentRun = SessionRun;

const NOTICES = ['inapp', 'email', 'sms', 'push'] as const satisfies readonly AgentRun['notice'][];

export function BackgroundRunStart({
  sessionId,
  task,
  ask,
  disabled,
  background,
  onBackground,
}: {
  sessionId: string;
  task: string | undefined;
  ask: string;
  disabled: boolean;
  background: boolean;
  onBackground: (on: boolean) => void;
}) {
  const api = useApi();
  const { t } = agentRunCopy.useCopy();
  const [steps, setSteps] = useState('1');
  const [notice, setNotice] = useState<AgentRun['notice']>('inapp');
  const [started, setStarted] = useState<AgentRun | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const count = /^[1-9]\d{0,3}$/.test(steps) ? Number(steps) : null;

  const start = async () => {
    if (!task || count === null) return;
    setBusy(true);
    setRefusal(null);
    const requestId = `bg:${crypto.randomUUID()}`;
    const res = await api.call(AGENTS_RUN_BACKGROUND_START, { sessionId, requestId, task, ask, steps: count, notice });
    setBusy(false);
    if (res.ok) setStarted(res.data);
    else setRefusal(res.message);
  };

  return (
    <div>
      <CheckField label={t('background')} checked={background} onChange={onBackground} />
      {background ? (
        <>
          <p>{t('backgroundHint')}</p>
          <TextField label={t('steps')} inputMode="numeric" value={steps} onChange={setSteps} />
          <SelectField
            label={t('notice')}
            value={notice}
            onChange={(value) => setNotice(NOTICES.find((channel) => channel === value) ?? 'inapp')}
            options={NOTICES.map((channel) => ({ value: channel, label: t(`notice_${channel}`) }))}
          />
          <Button tone="primary" disabled={disabled || busy || !task || !ask.trim() || count === null} onClick={() => void start()}>
            {t('runButton')}
          </Button>
          {refusal ? (
            <p role="alert">
              <AgentRefusal message={refusal} lead={t('refused')} />
            </p>
          ) : null}
          {started ? (
            <p role="status">
              {t('started')}{' '}
              <code data-testid="run-id" lang="zxx">
                {started.runId}
              </code>{' '}
              · <span data-testid="run-status">{t(`state_${started.state}`)}</span>
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function AgentRefusal({ message, lead }: { message: string; lead: string }) {
  const refusal = agentRefusal(message);
  return (
    <>
      {lead} {refusal.words} {refusal.code ? <RefusalReference code={refusal.code} /> : null}
    </>
  );
}
