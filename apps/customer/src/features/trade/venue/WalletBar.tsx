import type { ReactNode } from 'react';
import { networkLabel } from '@intafaced/contracts/protocol-blockers';
import { Button } from '@intafaced/ui/lit';
import { NO_FIGURE } from '../../../shared/money';
import { useWallet } from '../../protocol';
import { venueCopy } from './venue-copy';

type WalletKey = { id: string; label: string; href?: string; onPress?: () => void; busy?: boolean };

export function WalletBar({ drawKey }: { drawKey?: (key: WalletKey) => ReactNode }) {
  const { t } = venueCopy.useCopy();
  const wallet = useWallet();
  const network = (id: number | null | undefined) =>
    id === null || id === undefined ? NO_FIGURE : networkLabel(id).known ? networkLabel(id).name : t('Network number', { id: String(id) });
  const withNumber = (id: number | null | undefined) =>
    id !== null && id !== undefined && networkLabel(id).known
      ? t('Network and number', { name: networkLabel(id).name, id: String(id) })
      : network(id);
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
              <dt className="app-label">{t('Network')}</dt>
              <dd className="app-label">{network(wallet.chainId)}</dd>
            </div>
          </dl>
          {wallet.guard && !wallet.guard.ok ? (
            <p role="alert">
              {t('Wrong network', { observed: withNumber(wallet.guard.observed), configured: withNumber(wallet.guard.configured) })}{' '}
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
