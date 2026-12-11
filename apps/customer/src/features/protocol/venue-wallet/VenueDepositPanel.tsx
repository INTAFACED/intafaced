import { useMemo } from 'react';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createVenueAccountApi } from './venue-account-api';
import { venueWalletCopy } from './venue-wallet-copy';
import { DepositTerms } from './DepositTerms';

/**
 * Where a deposit from the person's own wallet goes, as the venue publishes it (intafaced#14801): the same terms, under the
 * same network name, as Money's Deposit shows before the account is connected. Nothing while the venue door is off, not
 * answering, or names no deposit route: the page it sits on says the rest.
 */
export function VenueDepositPanel() {
  const { t } = venueWalletCopy.useCopy();
  const { api, userId } = useSession();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const door = useResource(
    (signal) => (userId ? account.status(signal) : Promise.resolve({ ok: true as const, data: { enabled: false as const } })),
    `venue-deposit-panel:${userId ?? 'out'}`,
  );
  const status = door.resource.status === 'ready' ? door.resource.data : null;
  const route = status && status.enabled && status.available ? (status.deposit ?? null) : null;
  if (!route) return null;
  return (
    <section aria-label={t('venueDepositsTitle')} className="lt-stack">
      <h3>{t('venueDepositsTitle')}</h3>
      <p className="lt-hint">{t('venueDepositsLead')}</p>
      <DepositTerms route={route} t={t} />
      <a className="lt-link" href="/wallet/venue">
        {t('venueDepositsOpen')}
      </a>
    </section>
  );
}
