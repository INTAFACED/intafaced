import { useId, useState } from 'react';
import { SUPPORT_AWAITING_MINE } from '@intafaced/contracts/support-awaiting-mine-procedures';
import { useResource } from '../../shared/resource';
import { Button } from '@intafaced/ui/lit';
import { useApi, useSession } from '../session';
import { helpCopy as copy } from './help-copy';
import { supportNewHref, supportRequestHref } from '../more';

export function ActionRequired() {
  const { userId } = useSession();
  return userId ? <WaitingBanner userId={userId} /> : null;
}

function WaitingBanner({ userId }: { userId: string }) {
  const { t } = copy.useCopy();
  const api = useApi();
  const waiting = useResource((signal) => api.call(SUPPORT_AWAITING_MINE, undefined, { signal }), `help-awaiting:${userId}`);
  const read = waiting.resource;
  if (read.status === 'loading') return null;
  if (read.status === 'failed')
    return (
      <section className="lt-stack" aria-label={t('actionRequiredTitle')} data-testid="action-required-unread">
        <p className="lt-hint">{t('actionRequiredUnread')}</p>
        <Button tone="secondary" onClick={waiting.reload}>
          {t('retry')}
        </Button>
      </section>
    );
  const { count, longestWaiting } = read.data;
  if (count === 0 || !longestWaiting) return null;
  return (
    <section className="lt-stack" role="status" aria-label={t('actionRequiredTitle')} data-testid="action-required">
      <h2>{t('actionRequiredTitle')}</h2>
      <p>
        {count === 1 ? (
          t('actionRequiredOne')
        ) : (
          <>
            <span lang="zxx">{count}</span> {t('actionRequiredMany')}
          </>
        )}
      </p>
      <a className="lt-button lt-button-primary" href={supportRequestHref(longestWaiting.ticketId)}>
        {t('actionRequiredOpen')}
      </a>
    </section>
  );
}

function supportDeskHref(query: string): string {
  const q = query.trim();
  return q ? `/support?${new URLSearchParams({ q })}` : '/support';
}

function requestDestination(query: string, found: boolean): string {
  return query.trim() && !found ? supportNewHref(query) : supportDeskHref(query);
}

export function RequestEntry({ query = '', found = true, contact = false }: { query?: string; found?: boolean; contact?: boolean }) {
  const { t } = copy.useCopy();
  const { session } = useSession();
  const [asking, setAsking] = useState(false);
  const prompt = useId();
  const destination = requestDestination(query, found);
  const toForm = Boolean(query.trim()) && !found;
  const label = t(contact || (session && toForm) ? 'contactSupport' : session ? 'requestOpenDesk' : 'requestStart');
  if (session)
    return (
      <a className="lt-button lt-button-secondary" href={destination}>
        {label}
      </a>
    );
  return (
    <>
      <Button tone="secondary" aria-expanded={asking} aria-controls={prompt} onClick={() => setAsking(true)}>
        {label}
      </Button>
      {asking && (
        <section id={prompt} className="lt-stack" role="status" data-testid="request-sign-in">
          <h2>{t('requestSignInTitle')}</h2>
          <p className="lt-hint">{t('requestSignInBody')}</p>
          <div className="lt-actions">
            <a className="lt-button lt-button-primary" href={`/login?redirect=${encodeURIComponent(destination)}`}>
              {t('requestSignIn')}
            </a>
            <Button tone="secondary" onClick={() => setAsking(false)}>
              {t('requestSignInClose')}
            </Button>
          </div>
        </section>
      )}
    </>
  );
}
