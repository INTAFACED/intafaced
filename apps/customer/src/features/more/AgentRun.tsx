// volt-room: /agents/runs/:runId
import { betaDropsLink } from '../../app/beta-links';
import { useRef, useState } from 'react';
import { type SessionRun } from '@intafaced/contracts/agents-runs';
import { Button, Text } from '@intafaced/ui/lit';
import {
  CheckField,
  KeyValue,
  ReadingTemplate,
  SelectField,
  ServiceOffNotice,
  TextAreaField,
  TextField,
} from '@intafaced/ui/lit/templates';
import { useApi } from '../session';
import { useBackoffPoll } from '../../shared/backoff-poll';
import { useResource } from '../../shared/resource';
import { useMounted } from '../../shared/outside';
import { serviceOffCopy } from '../../shared/service-off';
import { displayAmount } from '../../shared/money';
import { channelStatus } from '../notifications';
import { agentRunCopy } from './agent-run-copy';
import { agentRefusal } from './AgentsCatalogue';
import { RefusalReference } from '../../shared/refusal-reference';
import {
  AGENTS_RUN_BACKGROUND_GET,
  AGENTS_RUN_BACKGROUND_STOP,
  AGENTS_RUN_BACKGROUND_ASK_MORE,
  AGENTS_RUN_BACKGROUND_START,
  AGENTS_RUN_BACKGROUND_PAUSE,
  AGENTS_RUN_BACKGROUND_RESUME,
} from '@intafaced/contracts/agents-run-procedures';

export type AgentRun = SessionRun;

const NOTICES = ['inapp', 'email', 'sms', 'push'] as const satisfies readonly AgentRun['notice'][];
const ENDED: readonly AgentRun['state'][] = ['completed', 'stopped', 'failed'];
const POLL_MS = 1000;

export function agentRunId(path: string): string | null {
  const match = /^\/agents\/runs\/([0-9a-f-]{36})$/i.exec(path);
  return match ? match[1]! : null;
}

export function AgentRunPage({ runId }: { runId: string }) {
  const api = useApi();
  const { t } = agentRunCopy.useCopy();
  const offWords = serviceOffCopy.useCopy();
  const [run, setRun] = useState<AgentRun | null>(null);
  const [missing, setMissing] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [repeated, setRepeated] = useState(false);
  const [more, setMore] = useState('');
  const [busy, setBusy] = useState(false);

  const live = run === null || !ENDED.includes(run.state);
  const shown = useMounted(true);
  const polling = useRef(runId);
  polling.current = runId;
  useBackoffPoll(
    live ? `agent-run:${runId}` : null,
    async (signal) => {
      const asked = runId;
      const res = await api.call(AGENTS_RUN_BACKGROUND_GET, { runId: asked }, { signal });
      if (!shown.current || polling.current !== asked) return;
      if (res.ok) return setRun(res.data);
      if (res.message === 'agents.run_not_found' || res.code === 'NOT_FOUND') setMissing(true);
    },
    () => POLL_MS,
  );

  const notice = run?.notice ?? 'inapp';
  const channels = useResource(
    (signal) => (notice === 'inapp' ? Promise.resolve({ ok: true as const, data: [] }) : channelStatus(api, signal)),
    `agent-run-channels:${notice}`,
  );
  const channel = channels.resource.status === 'ready' ? channels.resource.data.find((c) => c.channel === notice) : undefined;
  const channelOff = channel && !channel.configured && notice !== 'inapp' ? (`vendor.${notice}` as const) : null;

  if (missing) {
    return (
      <ReadingTemplate
        title={t('title')}
        state={{ kind: 'ready' }}
        body={
          <section aria-labelledby="agent-run-missing">
            <Text as="h2" variant="heading" id="agent-run-missing">
              {t('notFound')}
            </Text>
            <p>{t('notFoundBody')}</p>
          </section>
        }
      />
    );
  }
  if (!run) return <ReadingTemplate title={t('title')} state={{ kind: 'loading' }} body={null} />;

  const act = async (path: 'run.background.pause' | 'run.background.resume') => {
    setBusy(true);
    setRefusal(null);
    setRepeated(false);
    const res = await (path === 'run.background.pause'
      ? api.call(AGENTS_RUN_BACKGROUND_PAUSE, { runId })
      : api.call(AGENTS_RUN_BACKGROUND_RESUME, { runId }));
    setBusy(false);
    if (res.ok) setRun(res.data);
    else setRefusal(res.message);
  };
  const stop = async () => {
    setBusy(true);
    setRefusal(null);
    const res = await api.call(AGENTS_RUN_BACKGROUND_STOP, { runId });
    setBusy(false);
    if (!res.ok) return setRefusal(res.message);
    setRun(res.data.run);
    setRepeated(res.data.repeated);
  };
  const askMore = async () => {
    setBusy(true);
    setRefusal(null);
    setRepeated(false);
    const res = await api.call(AGENTS_RUN_BACKGROUND_ASK_MORE, { runId, text: more });
    setBusy(false);
    if (!res.ok) return setRefusal(res.message);
    setRun(res.data);
    setMore('');
  };

  const ended = ENDED.includes(run.state);
  const taken = run.steps.filter((s) => s.state !== 'in_flight').length;
  const offAction = notice === 'email' ? t('emailAction') : notice === 'sms' ? t('smsAction') : t('pushAction');
  return (
    <ReadingTemplate
      title={t('title')}
      state={{ kind: 'ready' }}
      body={
        <section aria-label={t('run')}>
          <Text as="h2" variant="heading">
            {t('run')}
          </Text>
          <KeyValue
            rows={[
              { label: t('status'), value: <span data-testid="run-status">{t(`state_${run.state}`)}</span> },
              { label: t('ask'), value: run.ask },
              { label: t('progress'), value: t('progressValue', { done: taken, total: run.stepsTotal }) },
            ]}
          />
          {run.failureCode ? (
            <p role="alert">
              <AgentRefusal message={run.failureCode} lead={t('failed')} />
            </p>
          ) : null}
          {run.resumedAt ? <p>{t('resumedFrom')}</p> : null}
          {channelOff ? (
            <ServiceOffNotice
              code={channelOff}
              sentence={offWords.t('sentence', { action: offAction, dependency: offWords.t(channelOff) })}
              role="note"
            />
          ) : null}
          <div role="region" aria-label={t('stepsTitle')} tabIndex={0}>
            <table className="lt-table">
              <thead>
                <tr>
                  <th scope="col">{t('colStep')}</th>
                  <th scope="col">{t('colState')}</th>
                  <th scope="col">{t('colReply')}</th>
                  <th scope="col">{t('colCost')}</th>
                </tr>
              </thead>
              <tbody>
                {run.steps.map((step) => (
                  <tr key={step.n}>
                    <td data-label={t('colStep')}>{step.n}</td>
                    <td data-label={t('colState')}>{t(`step_${step.state}`)}</td>
                    <td data-label={t('colReply')} lang="und">
                      {step.reply ?? '—'}
                    </td>
                    <td data-label={t('colCost')}>{step.cost === null ? '—' : displayAmount(step.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <section role="region" aria-label={t('reply')}>
            <Text as="h3" variant="label">
              {t('reply')}
            </Text>
            {run.state === 'completed' && run.reply ? <p lang="und">{run.reply}</p> : <p>{t('noReply')}</p>}
          </section>
          {run.state === 'stopped' ? (
            <>
              <p>{t('stoppedNote')}</p>
              {run.stop ? (
                <p>{run.stop.unpaid ? t('unpaid') : t('settled', { amount: displayAmount(run.stop.billed), asset: run.stop.assetId })}</p>
              ) : null}
            </>
          ) : null}
          {repeated ? <p role="status">{t('alreadyStopped')}</p> : null}
          {refusal ? (
            <p role="alert">
              <AgentRefusal message={refusal} lead={t('refused')} />
            </p>
          ) : null}
          <div className="lt-actions">
            {run.state === 'paused' ? (
              <Button tone="primary" disabled={busy} onClick={() => void act('run.background.resume')}>
                {t('resume')}
              </Button>
            ) : (
              <Button tone="primary" disabled={busy || ended} onClick={() => void act('run.background.pause')}>
                {t('pause')}
              </Button>
            )}
            <Button tone="secondary" disabled={busy || run.state === 'completed' || run.state === 'failed'} onClick={() => void stop()}>
              {t('stop')}
            </Button>
          </div>
          <TextAreaField label={t('askMoreLabel')} value={more} onChange={setMore} maxLength={20000} />
          <Button tone="primary" disabled={busy || ended || !more.trim()} onClick={() => void askMore()}>
            {t('askMore')}
          </Button>
        </section>
      }
    />
  );
}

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
              {betaDropsLink(`/agents/runs/${started.runId}`) ? null : (
                <>
                  {' · '}
                  <a href={`/agents/runs/${started.runId}`}>{t('open')}</a>
                </>
              )}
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
