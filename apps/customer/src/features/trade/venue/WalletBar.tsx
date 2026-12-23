import type { ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { useWallet } from '../../protocol';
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

/** `uses`: every network the page reads this wallet on. Without it the bar names only the one the wallet signs on now. */
export function WalletBar({ drawKey, uses }: { drawKey?: (key: WalletKey) => ReactNode; uses?: readonly number[] }) {
  const { t } = venueCopy.useCopy();
  const wallet = useWallet();
  const networks = uses && uses.length > 1 && wallet.guard?.ok !== false ? uses : [wallet.chainId];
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
              <dt className="app-label">{t(networks.length > 1 ? 'Networks' : 'Network')}</dt>
              <dd className="app-label">{networks.map(networkWords).join(', ')}</dd>
            </div>
          </dl>
          {wallet.guard && !wallet.guard.ok ? (
            <p role="alert">
              {t('Wrong network', { observed: networkWords(wallet.guard.observed), configured: networkWords(wallet.guard.configured) })}{' '}
              <Button tone="primary" onClick={() => void wallet.switchNetwork()}>
                {t('Switch network')}
              </Button>
            </p>
          ) : null}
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
