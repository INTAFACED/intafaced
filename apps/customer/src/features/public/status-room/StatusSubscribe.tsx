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
import { Choice, Fail, Fields, Icon, Key, Note, Panel, PanelKeys, Row, Rows, Skel, TextField } from '@intafaced/ui/app';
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
      <p className="app-pline">{t('lead')}</p>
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
      {policy ? (
        <div data-testid="status-subscribe-channels">
          <Rows>
            {policy.email ? (
              <li data-testid="status-subscribe-email-off">
                <Row size="card" lead={<Icon name="mail" small />} name={t('emailOff')} sub={<small lang="zxx">{policy.email}</small>} />
              </li>
            ) : null}
            <li>
              <Row size="card" lead={<Icon name="send" small />} name={t('smsOff')} sub={<small lang="zxx">{policy.sms}</small>} />
            </li>
            <li>
              <Row size="card" lead={<Icon name="bell" small />} name={t('pushOff')} sub={<small lang="zxx">{policy.push}</small>} />
            </li>
          </Rows>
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
        <form onSubmit={(event) => void submit(event)}>
          <Fields>
            <TextField
              label={t('email')}
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </Fields>
          <fieldset className="app-fields">
            <Choice type="radio" name="scope" checked={all} onChange={(on) => on && setAll(true)}>
              {t('allComponents')}
            </Choice>
            {components.length > 0 ? (
              <Choice type="radio" name="scope" checked={!all} onChange={(on) => on && setAll(false)}>
                {t('pickComponents')}
              </Choice>
            ) : null}
            {!all
              ? components.map((component) => (
                  <Choice
                    key={component.id}
                    name="component"
                    value={component.id}
                    checked={picked.includes(component.id)}
                    onChange={(checked) => setPicked((now) => (checked ? [...now, component.id] : now.filter((id) => id !== component.id)))}
                  >
                    {component.name}
                  </Choice>
                ))
              : null}
          </fieldset>
          <PanelKeys>
            <Key variant="grey" type="submit" disabled={busy || (!all && picked.length === 0)}>
              {busy ? t('working') : t('subscribe')}
            </Key>
          </PanelKeys>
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
