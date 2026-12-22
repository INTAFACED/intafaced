import { useMemo } from 'react';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { createVenueAccountApi, type VenueDepositRoute } from './venue-account-api';
import { venueWalletCopy } from './venue-wallet-copy';
import { BetaMoney } from '../BetaMoney';
import { DepositTerms } from './DepositTerms';

export function useVenueDepositRoute(): VenueDepositRoute | null | 'checking' {
  const { api, userId } = useSession();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const door = useResource(
    (signal) => (userId ? account.status(signal) : Promise.resolve({ ok: true as const, data: { enabled: false as const } })),
    `venue-deposit-panel:${userId ?? 'out'}`,
  );
  if (door.resource.status === 'loading') return 'checking';
  const status = door.resource.status === 'ready' ? door.resource.data : null;
  return status && status.enabled && status.available ? (status.deposit ?? null) : null;
}

export function VenueDepositPanel({ route }: { route: VenueDepositRoute }) {
  const { t } = venueWalletCopy.useCopy();
  return (
    <section aria-label={t('venueDepositsTitle')} className="lt-stack">
      <h3>{t('venueDepositsTitle')}</h3>
      <p className="lt-hint">{t('venueDepositsLead')}</p>
      <DepositTerms route={route} t={t} />
      <BetaMoney chainId={route.chainId} className="lt-hint" />
      <a className="lt-link" href="/wallet/venue">
        {t('venueDepositsOpen')}
      </a>
    </section>
  );
}
