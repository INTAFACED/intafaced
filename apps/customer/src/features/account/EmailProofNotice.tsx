import { useSession } from '../session';
import { fetchMe } from '../../data/identity';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { emailProofNoticeCopy } from './email-proof-notice-copy';

/**
 * The trade-room gate notice (RC-identity-01, J-identity-01 step 8). svc-trade refuses a new custodial order while the
 * email is unproved; this says so before the person tries, and links to Account, where the confirmation link is sent.
 * Shows only when the service says the address is unproved: signed out, unknown or proved shows nothing.
 */
export function EmailProofNotice() {
  const { t } = emailProofNoticeCopy.useCopy();
  const { api, userId } = useSession();
  const { resource } = useResource(
    (signal): Promise<ApiResult<boolean>> =>
      userId
        ? fetchMe(api, signal).then((me) => ({ ok: true, data: me.kind === 'ok' && me.userId === userId && me.emailVerified === false }))
        : Promise.resolve({ ok: true, data: false }),
    `email-proof-notice:${userId}`,
  );
  const unproved = resource.status === 'ready' && resource.data;

  if (!unproved) return null;
  return (
    <section className="lt-callout lt-callout-warn" aria-labelledby="email-proof-notice-title">
      <h2 id="email-proof-notice-title" className="lt-panel-title">
        {t('title')}
      </h2>
      <p className="lt-note">{t('body')}</p>
      <a className="lt-link" href="/uc/account">
        {t('action')}
      </a>
    </section>
  );
}
