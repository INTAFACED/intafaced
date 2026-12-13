import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { selfFreezeCopy as copy } from './self-freeze-copy';
import { IDENTITY_AUTH_SELF_FREEZE_STATUS } from '@intafaced/contracts/identity-auth-procedures';

export function OwnFreezeNotice() {
  const { t, languageFor } = copy.useCopy();
  const { api, userId } = useSession();
  const status = useResource(
    (signal) =>
      userId ? api.call(IDENTITY_AUTH_SELF_FREEZE_STATUS, undefined, { signal }) : Promise.resolve({ ok: true as const, data: null }),
    `self-freeze:${userId}`,
  );
  if (status.resource.status !== 'ready' || !status.resource.data?.frozen) return null;
  return (
    <section
      className="notice"
      role="status"
      data-testid="own-freeze-notice"
      aria-label={t('walletTitle')}
      lang={languageFor('walletTitle')}
    >
      <h2>{t('walletTitle')}</h2>
      <p>{t('walletBody')}</p>
      <p>
        <a className="lt-link" href="/uc/safe">
          {t('walletLift')}
        </a>
      </p>
    </section>
  );
}
