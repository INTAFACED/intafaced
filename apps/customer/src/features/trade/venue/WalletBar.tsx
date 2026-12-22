import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useWallet } from '../../protocol';
import { Fold } from '../screen/futures/Fold';
import { venueCopy } from './venue-copy';

const NETWORK_NAMES: Readonly<Record<number, string>> = {
  8453: 'Base',
  42161: 'Arbitrum One',
  84532: 'Base Sepolia',
  421614: 'Arbitrum Sepolia',
};

type WalletKey = { id: string; label: string; href?: string; onPress?: () => void; busy?: boolean };

function networkWords(chainId: number | null | undefined): string {
  if (chainId === null || chainId === undefined) return '';
  const name = NETWORK_NAMES[chainId];
  return name ? `${name} (${chainId})` : String(chainId);
}

export function WalletBar({ drawKey, folded = false }: { drawKey?: (key: WalletKey) => ReactNode; folded?: boolean }) {
  const { t } = venueCopy.useCopy();
  const wallet = useWallet();
  if (drawKey) {
    const keys: WalletKey[] =
      wallet.status === 'connected' && wallet.guard && !wallet.guard.ok
        ? [{ id: 'switch', label: t('Switch network'), onPress: () => void wallet.switchNetwork() }]
        : wallet.wallets.length === 0
          ? [{ id: 'make', label: t('Make wallet short'), href: '/wallet/embedded' }]
          : wallet.wallets.map((entry) => ({
              id: entry.info.uuid,
              label: t('Connect wallet', { name: entry.info.name }),
              onPress: () => void wallet.connect(entry),
              busy: wallet.status === 'connecting',
            }));
    return (
      <>
        {keys.map(drawKey)}
        {wallet.problem ? <span role="alert">{wallet.problem}</span> : null}
      </>
    );
  }
  const wrongNetwork =
    wallet.guard && !wallet.guard.ok ? (
      <p role="alert">
        {t('Wrong network', { observed: String(wallet.guard.observed ?? ''), configured: String(wallet.guard.configured) })}{' '}
        <Button tone="primary" onClick={() => void wallet.switchNetwork()}>
          {t('Switch network')}
        </Button>
      </p>
    ) : null;
  if (folded && wallet.status === 'connected' && wallet.address) {
    const address = wallet.address.toLowerCase();
    return (
      <section aria-label={t('Your wallet')} data-testid="venue-wallet">
        <Fold
          name={t('Your wallet')}
          aside={
            <span className="lt-mono" title={address} data-testid="venue-wallet-address">
              {address}
            </span>
          }
        >
          <dl className="lt-kv">
            <div>
              <dt>{t('Connected address')}</dt>
              <dd className="lt-mono lt-wrap">{address}</dd>
            </div>
            <div>
              <dt>{t('Network')}</dt>
              <dd>{networkWords(wallet.chainId)}</dd>
            </div>
          </dl>
          <Button tone="secondary" size="sm" onClick={wallet.disconnect}>
            {t('Disconnect')}
          </Button>
        </Fold>
        {wrongNetwork}
        {wallet.problem ? (
          <p className="lt-refusal" role="alert">
            {wallet.problem}
          </p>
        ) : null}
      </section>
    );
  }
  return (
    <section className="lt-stack" aria-label={t('Your wallet')} data-testid="venue-wallet">
      <h2>{t('Your wallet')}</h2>
      {wallet.status === 'connected' && wallet.address ? (
        <>
          <dl className="lt-kv">
            <div>
              <dt className="app-label">{t('Connected address')}</dt>
              <dd className="lt-mono lt-wrap app-label" title={wallet.address.toLowerCase()} data-testid="venue-wallet-address">
                {wallet.address.toLowerCase()}
              </dd>
            </div>
            <div>
              <dt className="app-label">{t('Network')}</dt>
              <dd className="app-label">{networkWords(wallet.chainId)}</dd>
            </div>
          </dl>
          {wrongNetwork}
          <div className="lt-actions">
            <Button tone="secondary" onClick={wallet.disconnect}>
              {t('Disconnect')}
            </Button>
          </div>
        </>
      ) : wallet.wallets.length === 0 ? (
        <>
          <p className="lt-hint">
            <span className="app-label">{t('No wallet')}</span>
          </p>
          <a className="lt-link" href="/wallet/embedded" data-testid="venue-wallet-make">
            {t('Make wallet')}
          </a>
        </>
      ) : (
        <div className="lt-actions">
          {wallet.wallets.map((entry) => (
            <Button
              key={entry.info.uuid}
              tone="primary"
              disabled={wallet.status === 'connecting'}
              onClick={() => void wallet.connect(entry)}
            >
              {t('Connect wallet', { name: entry.info.name })}
            </Button>
          ))}
        </div>
      )}
      {wallet.problem ? (
        <p className="lt-refusal" role="alert">
          {wallet.problem}
        </p>
      ) : null}
    </section>
  );
}
