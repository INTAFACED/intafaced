import { useState, type FormEvent } from 'react';
import { useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import {
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_GET,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UNSUBSCRIBE,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UPDATE,
} from '@intafaced/contracts/notify-status-page-procedures';
import { Choice, Key, PanelKeys, TextField, What } from '@intafaced/ui/app';
import { useDataEnv } from '../../../data/hooks';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { statusPageFetcher, type StatusPage } from '../status';
import { statusSubscribeCopy } from '../status-subscribe-copy';
import { RefusalReference } from '../../../shared/refusal-reference';

export type View = ProcedureOutput<typeof NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_GET>;
type Refusal = Extract<ApiResult<unknown>, { ok: false }>;
type T = ReturnType<typeof statusSubscribeCopy.useCopy>['t'];

export const DEAD = new Set(['status.subscription_link_invalid', 'status.subscriber_unknown']);

const NONE: StatusPage['components'] = [];

export function ManageSubscription({ token, view, onChange, t }: { token: string; view: View; onChange: (view: View) => void; t: T }) {
  const { api } = useDataEnv();
  const componentsRead = useResource(
    (signal): Promise<ApiResult<StatusPage>> =>
      statusPageFetcher(api)(signal).then((answer) => (answer.ok ? answer : authoredRefusal('error', { key: 'loadFailed' }))),
    `status-manage-components:${keyOf(api)}`,
  ).resource;
  const components: StatusPage['components'] = componentsRead.status === 'ready' ? componentsRead.data.components : NONE;
  const [all, setAll] = useState(view.componentIds === null);
  const [picked, setPicked] = useState<string[]>(view.componentIds ?? []);
  const [webhook, setWebhook] = useState(view.webhookUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setSaved(false);
    setRefusal(null);
    const answer = await api.call(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UPDATE, {
      token,
      componentIds: all ? null : picked,
      webhookUrl: webhook.trim() === '' ? null : webhook.trim(),
    });
    setBusy(false);
    if (answer.ok) {
      onChange(answer.data);
      setSaved(true);
    } else setRefusal(answer);
  }

  async function leave() {
    if (busy) return;
    setBusy(true);
    const answer = await api.call(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UNSUBSCRIBE, { token });
    setBusy(false);
    if (answer.ok) onChange(answer.data);
    else setRefusal(answer);
  }

  return (
    <section data-testid="status-subscription-manage" data-state={view.state} aria-label={t('manageTitle')}>
      <What label={t('manageAddress')} value={view.email} />
      <What label={t('manageState')} value={<span data-testid="status-subscription-state">{t(`state_${view.state}`)}</span>} />
      {view.state === 'active' ? (
        <form onSubmit={(event) => void save(event)}>
          <fieldset className="app-fields">
            <Choice type="radio" name="scope" checked={all} onChange={(on) => on && setAll(true)}>
              {t('allComponents')}
            </Choice>
            <Choice type="radio" name="scope" checked={!all} onChange={(on) => on && setAll(false)}>
              {t('pickComponents')}
            </Choice>
            {!all
              ? components.map((component) => (
                  <Choice
                    key={component.id}
                    name="component"
                    value={component.id}
                    checked={picked.includes(component.id)}
                    onChange={(on) => setPicked((now) => (on ? [...now, component.id] : now.filter((id) => id !== component.id)))}
                  >
                    {component.name}
                  </Choice>
                ))
              : null}
          </fieldset>
          <div className="app-fields">
            <TextField
              label={t('webhook')}
              hint={t('webhookHint')}
              type="url"
              inputMode="url"
              value={webhook}
              onChange={(event) => setWebhook(event.target.value)}
            />
          </div>
          <PanelKeys>
            <Key variant="grey" type="submit" disabled={busy || (!all && picked.length === 0)}>
              {busy ? t('saving') : t('save')}
            </Key>
            <Key variant="line" onClick={() => void leave()} disabled={busy}>
              {t('leave')}
            </Key>
          </PanelKeys>
          {saved ? (
            <p className="app-pline" role="status" data-testid="status-subscription-saved">
              {t('saved')}
            </p>
          ) : null}
          {refusal ? (
            <p className="app-pline" role="alert" data-testid="status-subscription-refused">
              {refusal.code === 'status.webhook_target_refused'
                ? t('webhookRefused')
                : refusal.code === 'status.component_unknown'
                  ? t('componentUnknown')
                  : t('failed')}{' '}
              <RefusalReference code={refusal.code} />
            </p>
          ) : null}
        </form>
      ) : null}
    </section>
  );
}
