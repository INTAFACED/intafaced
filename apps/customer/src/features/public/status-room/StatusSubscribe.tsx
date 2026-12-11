import { RefusalCode } from '../../../shared/RefusalCode';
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
import { Button, Checkbox, Field, Radio } from '@intafaced/ui/lit';
import { useDataEnv } from '../../../data/hooks';
import type { ApiResult } from '../../../shared/api';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { solveStatusChallenge, type StatusPage } from '../status';
import { statusSubscribeCopy } from '../status-subscribe-copy';

type Policy = ProcedureOutput<typeof NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_POLICY>;
type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type Outcome = { kind: 'sent' } | { kind: 'pending' } | { kind: 'failed' } | { kind: 'refused'; refusal: Refusal };

/**
 * The subscribe form on /status (SP-status-04). Email only: text messages and app notifications are named as not
 * connected. The form solves the service's proof-of-work challenge in the browser before it sends; a blank owner
 * safeguard keeps the form closed with the reason.
 */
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
      // Left the page (aborted), or this browser cannot hash: either way the form is usable again.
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
    <section className="lt-stack" aria-labelledby="status-subscribe" data-testid="status-subscribe">
      <h2 id="status-subscribe">{t('title')}</h2>
      <p className="lt-hint">{t('lead')}</p>
      {policy === null && !policyFailed ? <p role="status">{t('policyLoading')}</p> : null}
      {policyFailed ? (
        <p role="alert">
          {t('policyFailed')}{' '}
          <Button tone="quiet" onClick={policyRead.reload}>
            {t('retry')}
          </Button>
        </p>
      ) : null}
      {policy ? (
        <ul data-testid="status-subscribe-channels">
          {policy.email ? (
            <li data-testid="status-subscribe-email-off">
              {t('emailOff')} <small lang="zxx">{policy.email}</small>
            </li>
          ) : null}
          <li>
            {t('smsOff')} <small lang="zxx">{policy.sms}</small>
          </li>
          <li>
            {t('pushOff')} <small lang="zxx">{policy.push}</small>
          </li>
        </ul>
      ) : null}
      {closed ? (
        <p role="status" data-testid="status-subscribe-closed">
          {t('unset')} <small lang="zxx">{policy?.challengeBits === null ? 'status.challenge_unset' : 'status.rate_limit_unset'}</small>
        </p>
      ) : null}
      {policy && !closed ? (
        <form className="lt-stack" onSubmit={(event) => void submit(event)}>
          <Field
            label={t('email')}
            type="email"
            name="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <fieldset className="lt-stack">
            <Radio name="scope" checked={all} onSelect={() => setAll(true)}>
              {t('allComponents')}
            </Radio>
            {components.length > 0 ? (
              <Radio name="scope" checked={!all} onSelect={() => setAll(false)}>
                {t('pickComponents')}
              </Radio>
            ) : null}
            {!all
              ? components.map((component) => (
                  <Checkbox
                    key={component.id}
                    name="component"
                    value={component.id}
                    checked={picked.includes(component.id)}
                    onCheckedChange={(checked) =>
                      setPicked((now) => (checked ? [...now, component.id] : now.filter((id) => id !== component.id)))
                    }
                  >
                    {component.name}
                  </Checkbox>
                ))
              : null}
          </fieldset>
          <div className="lt-actions">
            <Button type="submit" tone="primary" disabled={busy || (!all && picked.length === 0)}>
              {busy ? t('working') : t('subscribe')}
            </Button>
          </div>
          {busy ? <p className="lt-hint">{t('workingHint')}</p> : null}
        </form>
      ) : null}
      {outcome?.kind === 'sent' ? (
        <p role="status" data-testid="status-subscribe-sent">
          {t('sent')}
        </p>
      ) : null}
      {outcome?.kind === 'pending' ? (
        <p role="status" data-testid="status-subscribe-pending">
          {t('pending')} <small lang="zxx">vendor.email</small>
        </p>
      ) : null}
      {outcome?.kind === 'failed' ? (
        <p role="alert" data-testid="status-subscribe-refused">
          {t('failed')}
        </p>
      ) : null}
      {outcome?.kind === 'refused' ? (
        <p role="alert" data-testid="status-subscribe-refused">
          {refusalText(outcome.refusal.code, t)} <RefusalCode code={outcome.refusal.code} />
        </p>
      ) : null}
    </section>
  );
}

function refusalText(code: string | undefined, t: ReturnType<typeof statusSubscribeCopy.useCopy>['t']): string {
  if (code === 'status.rate_limited') return t('rateLimited');
  if (code === 'status.challenge_failed') return t('challengeFailed');
  if (code === 'status.challenge_unset' || code === 'status.rate_limit_unset') return t('unset');
  if (code === 'status.component_unknown') return t('componentUnknown');
  return t('failed');
}
