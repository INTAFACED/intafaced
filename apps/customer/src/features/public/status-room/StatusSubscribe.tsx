import { useRef, useState, type FormEvent } from 'react';
import { useLeave } from '../../../shared/leave';
import { useKept } from '../../../shared/kept';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import {
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CHALLENGE,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_POLICY,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_SUBSCRIBE,
} from '@intafaced/contracts/notify-status-page-procedures';
import { ChipGroup, Choice, Fail, Icon, Key, Note, Panel, Row, Rows, Skel, TextField } from '@intafaced/ui/app';
import { useDataEnv } from '../../../data/hooks';
import type { ApiResult } from '../../../shared/api';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { solveStatusChallenge, type StatusPage } from '../status';
import { statusSubscribeCopy } from '../status-subscribe-copy';
import { RefusalReference } from '../../../shared/refusal-reference';

type Policy = ProcedureOutput<typeof NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_POLICY>;
type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Outcome = { kind: 'sent' } | { kind: 'pending' } | { kind: 'failed' } | { kind: 'refused'; refusal: Refusal };

export function StatusSubscribe({ components }: { components: StatusPage['components'] }) {
  const { t } = statusSubscribeCopy.useCopy();
  const { api } = useDataEnv();
  const policyRead = useResource(
    (): Promise<ApiResult<Policy>> => api.call(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_POLICY, undefined),
    `status-subscribe-policy:${keyOf(api)}`,
  );
  const policy = useKept(policyRead.resource.status === 'ready' ? policyRead.resource.data : null);
  const policyFailed = policyRead.resource.status === 'failed';
  const [email, setEmail] = useState('');
  const [all, setAll] = useState(true);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const abort = useRef<AbortController | null>(null);

  useLeave(() => abort.current?.abort());

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setOutcome(null);
    abort.current = new AbortController();
    const challenge = await api.call(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CHALLENGE, undefined);
    if (!challenge.ok) {
      setBusy(false);
      setOutcome({ kind: 'refused', refusal: challenge });
      return;
    }
    let nonce: string;
    try {
      nonce = await solveStatusChallenge(challenge.data, abort.current.signal);
    } catch {
      setBusy(false);
      if (!abort.current.signal.aborted) setOutcome({ kind: 'failed' });
      return;
    }
    const answer = await api.call(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_SUBSCRIBE, {
      email,
      componentIds: all ? null : picked,
      challenge: { token: challenge.data.token, nonce },
    });
    setBusy(false);
    if (!answer.ok) setOutcome({ kind: 'refused', refusal: answer });
    else setOutcome({ kind: answer.data.state === 'confirmation_pending' ? 'pending' : 'sent' });
  }

  const closed = policy !== null && (policy.challengeBits === null || !policy.rateLimitSet);
  return (
    <Panel title={t('title')} headingId="status-subscribe" testId="status-subscribe" id="subscribe">
      {policy === null && !policyFailed ? <Skel rows={1} label={t('policyLoading')} /> : null}
      {policyFailed ? (
        <Fail
          icon="refresh"
          name={t('policyFailed')}
          action={
            <Key variant="grey" onClick={policyRead.reload}>
              {t('retry')}
            </Key>
          }
        />
      ) : null}
      {policy?.email ? (
        <div data-testid="status-subscribe-email-off">
          <Note name={t('emailOff')} sub={<small lang="zxx">{policy.email}</small>} />
        </div>
      ) : null}
      {closed ? (
        <div role="status" data-testid="status-subscribe-closed">
          <Note
            name={t('unset')}
            sub={<small lang="zxx">{policy?.challengeBits === null ? 'status.challenge_unset' : 'status.rate_limit_unset'}</small>}
          />
        </div>
      ) : null}
      {policy && !closed ? (
        <form className="app-panelform" onSubmit={(event) => void submit(event)}>
          <TextField
            label={t('email')}
            hideLabel
            type="email"
            autoComplete="email"
            required
            placeholder={t('placeholder')}
            hint={t('hint')}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          {components.length > 0 ? (
            <ChipGroup
              label={t('which')}
              options={[
                { id: 'all', label: t('chipAll') },
                { id: 'pick', label: t('chipPick') },
              ]}
              chosen={all ? 'all' : 'pick'}
              onChoose={(id) => setAll(id === 'all')}
            />
          ) : null}
          {!all ? (
            <fieldset className="app-fields" aria-label={t('pickComponents')}>
              {components.map((component) => (
                <Choice
                  key={component.id}
                  name="component"
                  value={component.id}
                  checked={picked.includes(component.id)}
                  onChange={(checked) => setPicked((now) => (checked ? [...now, component.id] : now.filter((id) => id !== component.id)))}
                >
                  {component.name}
                </Choice>
              ))}
            </fieldset>
          ) : null}
          <div>
            <Key variant="grey" type="submit" disabled={busy || (!all && picked.length === 0)}>
              <Icon name="mail" small />
              {busy ? t('working') : t('subscribe')}
            </Key>
          </div>
          {busy ? <p className="app-pline">{t('workingHint')}</p> : null}
        </form>
      ) : null}
      {outcome?.kind === 'sent' ? (
        <p className="app-pline" role="status" data-testid="status-subscribe-sent">
          {t('sent')}
        </p>
      ) : null}
      {outcome?.kind === 'pending' ? (
        <p className="app-pline" role="status" data-testid="status-subscribe-pending">
          {t('pending')} <small lang="zxx">vendor.email</small>
        </p>
      ) : null}
      {outcome?.kind === 'failed' ? (
        <p className="app-pline" role="alert" data-testid="status-subscribe-refused">
          {t('failed')}
        </p>
      ) : null}
      {outcome?.kind === 'refused' ? (
        <p className="app-pline" role="alert" data-testid="status-subscribe-refused">
          {refusalText(outcome.refusal.code, t)} {outcome.refusal.code ? <RefusalReference code={outcome.refusal.code} /> : null}
        </p>
      ) : null}
      {policy ? (
        <details className="app-panelmore" data-testid="status-subscribe-channels">
          <summary>{t('otherChannels')}</summary>
          <Rows>
            <li>
              <Row size="card" lead={<Icon name="send" small />} name={t('smsOff')} sub={<small lang="zxx">{policy.sms}</small>} />
            </li>
            <li>
              <Row size="card" lead={<Icon name="bell" small />} name={t('pushOff')} sub={<small lang="zxx">{policy.push}</small>} />
            </li>
          </Rows>
        </details>
      ) : null}
    </Panel>
  );
}

function refusalText(code: string | undefined, t: ReturnType<typeof statusSubscribeCopy.useCopy>['t']): string {
  if (code === 'status.rate_limited') return t('rateLimited');
  if (code === 'status.challenge_failed') return t('challengeFailed');
  if (code === 'status.challenge_unset' || code === 'status.rate_limit_unset') return t('unset');
  if (code === 'status.component_unknown') return t('componentUnknown');
  return t('failed');
}
