import { useMemo } from 'react';
import { ButtonLink } from '@intafaced/ui/lit';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { useConnects } from './connect-wallet';
import { createVenueWalletApi, type VenueConnection, type VenueMadeWallet } from './venue-wallet-api';
import { venueWalletCopy } from './venue-wallet-copy';

type T = ReturnType<typeof venueWalletCopy.useCopy>['t'];

export type AccountLink = 'live' | 'expired' | 'blocked' | 'none';

export function accountLinkOf(
  connections: readonly VenueConnection[],
  address: string,
  now: number,
  made: VenueMadeWallet | null = null,
): AccountLink {
  const found = connections.find((c) => c.address.toLowerCase() === address.toLowerCase());
  if (found?.status === 'blocked') return 'blocked';
  if (made && made.address.toLowerCase() === address.toLowerCase())
    return made.status === 'live' || made.status === 'blocked' || made.status === 'expired' ? made.status : 'none';
  if (!found) return 'none';
  if (found.status === 'expired' || Date.parse(found.expiresAt) <= now) return 'expired';
  return 'live';
}

export function AccountLinkNote({ link, href, t }: { link: AccountLink | 'unread'; href: string | null; t: T }) {
  if (link === 'live')
    return (
      <p className="lt-hint" data-account-link="live">
        {t('linkLive')}
      </p>
    );
  if (link === 'blocked')
    return (
      <p className="lt-refusal" data-account-link="blocked">
        {t('linkBlocked')}
      </p>
    );
  if (link === 'unread')
    return (
      <p className="lt-hint" data-account-link="unread">
        {t('linkUnread')}
      </p>
    );
  return (
    <div className="lt-stack lt-stack-tight" data-account-link={link}>
      <p className="lt-hint">{t(link === 'none' ? 'linkNone' : 'linkExpired')}</p>
      {href ? (
        <ButtonLink tone="primary" size="sm" href={href} data-testid="account-link-connect">
          {t(link === 'none' ? 'linkNoneAction' : 'linkExpiredAction')}
        </ButtonLink>
      ) : (
        <p className="lt-hint">{t('linkHidden')}</p>
      )}
    </div>
  );
}

export function WalletAccountLink({ address, href }: { address: string; href: string | null }) {
  const { t } = venueWalletCopy.useCopy();
  const { api, userId } = useSession();
  const venue = useMemo(() => createVenueWalletApi(api), [api]);
  const { resource } = useResource((signal) => venue.status(signal), `venue-wallet:${userId ?? 'out'}:${useConnects()}`);
  if (!userId || resource.status === 'loading') return null;
  const link = resource.status === 'failed' ? 'unread' : accountLinkOf(resource.data.connections, address, Date.now(), resource.data.made);
  return <AccountLinkNote link={link} href={href} t={t} />;
}
