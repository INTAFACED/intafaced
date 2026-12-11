import { useId, useState, type Ref } from 'react';
import {
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CONFIRM,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_GET,
  NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UNSUBSCRIBE,
} from '@intafaced/contracts/notify-status-page-procedures';
import { Button } from '@intafaced/ui/lit';
import { held, useResource } from '../../../shared/resource';
import { keyOf } from '../../../shared/resource-key';
import { useLinkToken } from '../../../shared/link-token';
import { useDataEnv } from '../../../data/hooks';
import type { ApiResult } from '../../../shared/api';
import { RefusalReference } from '../../../shared/refusal-reference';
import { statusSubscribeCopy } from '../status-subscribe-copy';
import { DEAD, ManageSubscription, type View } from './ManageSubscription';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export type StatusPart = 'confirm' | 'manage' | 'unsubscribe';

export function statusPart(search: string): StatusPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return at === 'confirm' || at === 'manage' || at === 'unsubscribe' ? at : undefined;
}

export function StatusLinkPart({ at, headingRef }: { at: StatusPart; headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = statusSubscribeCopy.useCopy();
  const { api } = useDataEnv();
  const token = useLinkToken();
  const heading = useId();
  const readKey = `status-manage:${keyOf(api, at === 'manage' ? token || null : null)}`;
  const { resource } = useResource(
    (): Promise<ApiResult<View>> => (at === 'manage' && token ? api.call(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_GET, { token }) : held()),
    readKey,
  );
  const [manageToken, setManageToken] = useState<string | null>(at === 'manage' ? token || null : null);
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const shown = view ?? (at === 'manage' && resource.status === 'ready' ? resource.data : null);
  const read: Refusal | null = at === 'manage' && resource.status === 'failed' ? resource.failure : null;

  async function act() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    if (at === 'confirm') {
      const answer = await api.call(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_CONFIRM, { token });
      if (answer.ok) {
        const { manageToken: next, ...rest } = answer.data;
        setManageToken(next);
        setView(rest);
      } else setRefusal(answer);
    } else {
      const answer = await api.call(NOTIFY_STATUS_PAGE_SUBSCRIPTIONS_UNSUBSCRIBE, { token });
      if (answer.ok) setView(answer.data);
      else setRefusal(answer);
    }
    setBusy(false);
  }

  const deadCode = refusal?.code ?? read?.code;
  const dead = !token || DEAD.has(deadCode ?? '');
  const title = dead
    ? t('deadTitle')
    : at === 'unsubscribe'
      ? view
        ? t('leftTitle')
        : t('leaveTitle')
      : at === 'confirm'
        ? view
          ? t('confirmedTitle')
          : t('confirmTitle')
        : t('manageTitle');
  return (
    <section id={`status-${at}`} className="lt-stack" aria-labelledby={heading} data-testid={`status-subscription-${at}`}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {title}
      </h2>
      {dead ? (
        <div className="lt-refusal" role="alert" data-testid="status-subscription-dead">
          <p className="lt-refusal-body">{t('deadBody')}</p>
          {deadCode ? <RefusalReference code={deadCode} /> : null}
        </div>
      ) : at === 'unsubscribe' && view ? (
        <p role="status" data-testid="status-subscription-left">
          {t('leftBody')}
        </p>
      ) : at !== 'manage' && !view ? (
        <>
          <p className="lt-muted">{at === 'confirm' ? t('confirmIntro') : t('leaveIntro')}</p>
          <div className="lt-actions">
            <Button tone="primary" onClick={() => void act()} disabled={busy}>
              {at === 'confirm' ? (busy ? t('confirming') : t('confirm')) : busy ? t('leaving') : t('leave')}
            </Button>
          </div>
          {refusal ? (
            <p role="alert">
              {t('failed')} <RefusalReference code={refusal.code} />
            </p>
          ) : null}
        </>
      ) : shown && manageToken ? (
        <>
          <ManageSubscription token={manageToken} view={shown} onChange={setView} t={t} />
          <p className="lt-muted">{t('manageExplain')}</p>
        </>
      ) : read ? (
        <p role="alert">
          {t('manageFailed')} <RefusalReference code={read.code} />
        </p>
      ) : (
        <p role="status">{t('manageLoading')}</p>
      )}
    </section>
  );
}
