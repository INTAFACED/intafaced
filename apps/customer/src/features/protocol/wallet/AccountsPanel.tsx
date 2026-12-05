import { useMemo, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { DataTable, EmptyState, Failure, Panel } from '../volt/parts';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { useApi, useSession } from '../../session';
import { useAsOfText, useVenueMode, venueApi, venueCopy, VenueReconnecting } from '../../trade';
import { createProtocolApi } from '../api';
import { safetyCopy } from './safety-copy';
import { walletCopy } from './copy';
import { useWallet } from './WalletProvider';
import { AccountModePanel } from './AccountModePanel';
import { isFactoryUnset } from './wallet-text';

/**
 * /wallet/accounts (D-portfolio-wallet-02): the accounts the connected wallet controls on this network, read from the
 * service (its smart account by CREATE2 and whether it has code); the wallet's own sub-accounts on the trading venue,
 * as the venue lists them (J-dex-protocol-08 #4); and the multi-signature control, visible and disabled with its real
 * blocker until the multi-signature contract exists. Nothing here is a custodial balance: INTAFACED holds no sub-account.
 */
export function AccountsPanel() {
  const { language } = usePreferences();
  const { t } = safetyCopy.forLocale(language);
  const { t: tw } = walletCopy.forLocale(language);
  const wallet = useWallet();
  const connected = wallet.status === 'connected' ? wallet.address : null;
  // A wallet on another network is told so: the accounts read here are this network's, not the wallet's current one.
  const wrongNetwork = connected !== null && wallet.guard !== null && wallet.guard !== undefined && !wallet.guard.ok;
  const owner = wrongNetwork ? null : connected;
  const headers = [t('hdr_account'), t('hdr_address'), t('hdr_status')];
  return (
    <>
      <AccountModePanel />
      <Panel title={t('subAccountsTitle')}>
        <p className="lt-hint">{t('subAccountsNote')}</p>
        {owner ? (
          <OwnedAccounts owner={owner} headers={headers} />
        ) : (
          <DataTable label={t('subAccountsTitle')} headers={headers}>
            <tr>
              <td colSpan={headers.length}>
                <EmptyState title={wrongNetwork ? t('accountsWrongNetwork') : tw('needsWallet')} />
              </td>
            </tr>
          </DataTable>
        )}
        <VenueSubAccounts owner={owner} />
        <p className="lt-hint">{t('custodialNote')}</p>
      </Panel>
      <Panel title={t('multisigTitle')}>
        <p className="lt-hint">{t('multisigNote')}</p>
        <Button tone="secondary" disabled aria-disabled="true" aria-describedby="wallet-multisig-blocker">
          {t('multisigCreate')}
        </Button>
        <p id="wallet-multisig-blocker" className="lt-hint" role="note" data-blocker="multisig_contract">
          {t('multisigBlocked')}
        </p>
      </Panel>
    </>
  );
}

function OwnedAccounts({ owner, headers }: { owner: string; headers: string[] }) {
  const { language } = usePreferences();
  const { t } = safetyCopy.forLocale(language);
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const { resource, reload } = useResource((signal) => api.predictAccount(owner, signal), `wallet:accounts:${owner.toLowerCase()}`);
  return (
    <DataTable label={t('subAccountsTitle')} headers={headers}>
      <tr>
        <td>{t('accountWallet')}</td>
        <td className="lt-mono">{owner}</td>
        <td>{t('accountWalletStatus')}</td>
      </tr>
      <tr data-account="smart">
        <td>{t('accountSmart')}</td>
        <td className="lt-mono">{resource.status === 'ready' ? resource.data.address : '—'}</td>
        <td>
          {resource.status === 'loading' ? (
            <span role="status">{t('accountReading')}</span>
          ) : resource.status === 'ready' ? (
            resource.data.deployed ? (
              t('accountDeployed')
            ) : (
              t('accountNotDeployed')
            )
          ) : isFactoryUnset(resource.failure.message) ? (
            t('accountFactoryUnset')
          ) : (
            <Failure result={resource.failure} retry={reload} />
          )}
        </td>
      </tr>
    </DataTable>
  );
}

/**
 * The wallet's own sub-accounts on the trading venue, read on its main venue account through svc-trade's user-venue door
 * (`/venue/sub-accounts`): each with the name and address the venue gives it, the venue named, with the venue's as-of
 * time. Signed out, with the door off, or with the venue down, it says which, and lists nothing.
 */
function VenueSubAccounts({ owner }: { owner: string | null }) {
  const { language } = usePreferences();
  const { t } = safetyCopy.forLocale(language);
  const { userId } = useSession();
  const mode = useVenueMode();
  let body: ReactNode;
  if (!userId) body = <p className="lt-hint">{t('venueSubsSignIn')}</p>;
  else if (mode.mode === 'checking')
    body = mode.retrying ? <VenueReconnecting mode={mode} /> : <p role="status">{t('venueSubsChecking')}</p>;
  else if (mode.mode === 'off') body = <p className="lt-hint">{t('venueSubsOff')}</p>;
  else if (!mode.status.available)
    body = (
      <p role="alert" data-code={mode.status.refusal.code}>
        {t('venueSubsDown', { detail: mode.status.refusal.detail })}
      </p>
    );
  else if (!owner) body = null;
  else body = <VenueSubAccountList owner={owner} venueName={mode.status.venue.displayName} test={mode.status.test} />;
  return (
    <section data-section="venue-sub-accounts">
      <h3>{t('venueSubsTitle')}</h3>
      {body}
    </section>
  );
}

function VenueSubAccountList({ owner, venueName, test }: { owner: string; venueName: string; test: boolean }) {
  const { language } = usePreferences();
  const { t } = safetyCopy.forLocale(language);
  const { api } = useSession();
  const venue = useMemo(() => venueApi(api), [api]);
  const { resource, reload } = useResource((signal) => venue.subAccounts(owner, signal), `wallet:venue-subs:${owner.toLowerCase()}`);
  const headers = [t('hdr_name'), t('hdr_address')];
  const venueWords = venueCopy.useCopy().t;
  const asOfText = useAsOfText();
  return (
    <>
      <p data-testid="venue-subs-venue">
        {t('venueSubsOn', { venue: venueName })}{' '}
        {test ? (
          <span className="lt-test" data-testid="venue-test" title={venueWords('Venue TEST note')}>
            {venueWords('TEST')}
          </span>
        ) : null}
      </p>
      {resource.status === 'loading' ? (
        <p role="status">{t('accountReading')}</p>
      ) : resource.status === 'failed' ? (
        <Failure result={resource.failure} retry={reload} />
      ) : (
        <>
          <DataTable label={t('venueSubsTitle')} headers={headers}>
            {resource.data.value.length === 0 ? (
              <tr>
                <td colSpan={headers.length}>
                  <EmptyState title={t('venueSubsNone', { venue: venueName })} />
                </td>
              </tr>
            ) : (
              resource.data.value.map((sub) => (
                <tr key={sub.subAccount} data-sub-account={sub.subAccount}>
                  <td>{sub.name}</td>
                  <td className="lt-mono">{sub.subAccount}</td>
                </tr>
              ))
            )}
          </DataTable>
          {resource.data.asOf ? <p data-testid="venue-as-of">{asOfText(resource.data.asOf)}</p> : null}
        </>
      )}
    </>
  );
}
