import { useId, useState } from 'react';
import { SUPPORT_AWAITING_MINE } from '@intafaced/contracts/support-awaiting-mine-procedures';
import { useResource } from '../../shared/resource';
import { Key } from '@intafaced/ui/app';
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
      <section className="app-panel" aria-label={t('actionRequiredTitle')} data-testid="action-required-unread">
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('actionRequiredUnread')}</p>
          <div className="app-keys">
            <Key variant="grey" onClick={waiting.reload}>
              {t('retry')}
            </Key>
          </div>
        </div>
      </section>
    );
  const { count, longestWaiting } = read.data;
  if (count === 0 || !longestWaiting) return null;
  return (
    <section className="app-panel" role="status" aria-label={t('actionRequiredTitle')} data-testid="action-required">
      <div className="app-panel__head">
        <h2 className="app-head">{t('actionRequiredTitle')}</h2>
      </div>
      <div className="app-panel__body">
        <p>
          {count === 1 ? (
            t('actionRequiredOne')
          ) : (
            <>
              <span lang="zxx">{count}</span> {t('actionRequiredMany')}
            </>
          )}
        </p>
        <div className="app-keys">
          <a className="app-key" href={supportRequestHref(longestWaiting.ticketId)}>
            {t('actionRequiredOpen')}
          </a>
        </div>
      </div>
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
      <a className="app-key" href={destination}>
        {label}
      </a>
    );
  return (
    <>
      <Key variant="grey" aria-expanded={asking} aria-controls={prompt} onClick={() => setAsking(true)}>
        {label}
      </Key>
      {asking && (
        <section id={prompt} className="app-note" role="status" data-testid="request-sign-in">
          <h2 className="app-head">{t('requestSignInTitle')}</h2>
          <p>{t('requestSignInBody')}</p>
          <div className="app-keys">
            <a className="app-key" href={`/login?redirect=${encodeURIComponent(destination)}`}>
              {t('requestSignIn')}
            </a>
            <Key variant="grey" onClick={() => setAsking(false)}>
              {t('requestSignInClose')}
            </Key>
          </div>
        </section>
      )}
    </>
  );
}
