import { useMemo, type ReactNode } from 'react';
import { HideBalancesProvider, ToastProvider, TooltipProvider, BrandBar } from '@intafaced/ui/lit';
import { isServiceNotConnected, networkLabel } from '../features/protocol/blockers';
import { createProtocolApi } from '../features/protocol/api';
import { protocolCopy } from '../features/protocol/copy';
import { ShellSwitch } from '../features/protocol/ShellSwitch';
import { shortAddress } from '../features/protocol/wallet/eip1193';
import { WalletGate, WalletProvider, useWallet } from '../features/protocol/wallet/WalletProvider';
import { RegionContext, isRegionBlocked } from '../features/protocol/region';
import { useApi, useSession } from '../features/session/session';
import { usePreferences } from '../shared/preferences';
import { useResource } from '../shared/resource';
import { SessionNotice } from './SessionNotice';
import { Button } from '../shared/ui';
import { isHiddenPath } from './feature-registry';
import { shellCopy } from './shell-copy';
import { ShellIcon, type ShellIconName } from './icons';
import { useSignOut } from './Shell';
import { AccountButton } from './TopBar';
import { BellPopover } from '../features/notifications/screen/BellPopover';
import '../features/protocol/web3-shell.css';
import { AlertPopups } from '../features/notifications/screen/AlertPopups';

const NAV = [
  { key: 'nav_swap', href: '/dex', icon: 'convert', match: (p: string) => p === '/dex' || p.startsWith('/dex/tokens') },
  { key: 'nav_pools', href: '/dex/pools', icon: 'margin', match: (p: string) => p.startsWith('/dex/pools') },
  { key: 'nav_positions', href: '/dex/positions', icon: 'activity', match: (p: string) => p.startsWith('/dex/positions') },
  { key: 'nav_wallet', href: '/wallet', icon: 'wallet', match: (p: string) => p.startsWith('/wallet') },
  { key: 'nav_explorer', href: '/chain', icon: 'search', match: (p: string) => p.startsWith('/chain') },
  { key: 'nav_protocol', href: '/protocol', icon: 'bank', match: (p: string) => p.startsWith('/protocol') },
] as const satisfies readonly { key: string; href: string; icon: ShellIconName; match: (p: string) => boolean }[];
const PHONE = ['nav_swap', 'nav_pools', 'nav_wallet', 'nav_explorer'] as const;

export function Web3Shell({ path, children }: { path: string; children: ReactNode }) {
  return (
    <WalletProvider scope={path} gate={false}>
      <Web3Frame path={path}>{children}</Web3Frame>
    </WalletProvider>
  );
}

function Web3Frame({ path, children }: { path: string; children: ReactNode }) {
  const wallet = useWallet();
  const { session } = useSession();
  const { logoutNote, signOut, retrySignOut } = useSignOut();
  const { t: shell } = shellCopy.useCopy();
  const { language } = usePreferences();
  const { t } = protocolCopy.forLocale(language);
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const chain = useResource((signal) => api.chainStatus(signal), 'web3-shell:chain').resource;
  const regionBlocked = chain.status === 'failed' && isRegionBlocked(chain.failure.code);
  const chip =
    chain.status === 'loading'
      ? t('networkChecking')
      : chain.status === 'failed'
        ? t('chipUnreachable', { reason: isServiceNotConnected(chain.failure.code) ? t('chipNotConnected') : t('chipNoAnswer') })
        : (() => {
            const label = networkLabel(chain.data.configuredChainId);
            return label.known ? `${label.name} · ${label.note.replace(/\.$/, '')}` : t('chipUnrecognised');
          })();
  return (
    <HideBalancesProvider hidden={false}>
      <TooltipProvider>
        <ToastProvider closeLabel={shell('Dismiss')}>
          <AlertPopups />
          <div className="if-app web3-app" data-shell="web3">
            <a href="#main" className="skip-link">
              {t('skip')}
            </a>
            <header data-testid="tb" className="tb web3-bar" data-obscures="top">
              <a className="tb-brand" href="/home" aria-label={t('shellHome')}>
                <BrandBar />
              </a>
              <ShellSwitch current="web3" here={path} />
              <nav data-testid="tb-nav" className="tb-nav" aria-label={t('shellNav')}>
                <ul>
                  {NAV.filter((item) => !isHiddenPath(item.href)).map((item) => (
                    <li key={item.key} data-testid="tb-item" className="tb-item">
                      <a data-testid="tb-tab" className="tb-tab" href={item.href} aria-current={item.match(path) ? 'page' : undefined}>
                        {t(item.key)}
                      </a>
                    </li>
                  ))}
                </ul>
              </nav>
              <nav className="web3-tools" aria-label={t('shellTools')}>
                <a className="tb-tab" href="/quant/editor">
                  {t('nav_algo')}
                </a>
              </nav>
              <div data-testid="tb-right" className="tb-right web3-chips">
                <span className="web3-chip" data-chip="network" role="status" title={chip}>
                  {chip}
                </span>
                <span className="web3-chip web3-chip--pill" data-chip="label">
                  {t('bannerPill')}
                </span>
                <span className="web3-chip" data-chip="wallet">
                  {wallet.status === 'connecting' || wallet.status === 'restoring'
                    ? t('walletConnecting')
                    : wallet.status === 'connected' && wallet.address && wallet.connected
                      ? wallet.guard?.ok
                        ? `${wallet.connected.info.name} · ${shortAddress(wallet.address)}`
                        : `${t('walletWrongNetwork')} · ${shortAddress(wallet.address)}`
                      : t('walletNone')}
                </span>
                {session ? null : (
                  <>
                    <a className="tb-login" href="/login">
                      {shell('Sign in')}
                    </a>
                    <a className="tb-signup" href="/register">
                      {shell('Sign up')}
                    </a>
                  </>
                )}
              </div>
              {session ? (
                <div className="tb-right web3-keys">
                  <BellPopover path={path} />
                  <AccountButton onSignOut={signOut} />
                </div>
              ) : null}
            </header>
            <main id="main" tabIndex={-1}>
              {logoutNote === 'not-confirmed' && (
                <p className="tb-note" role="status">
                  {shell('Not signed out yet. Reloading would sign you back in.')}{' '}
                  <Button variant="secondary" onClick={retrySignOut}>
                    {shell('Retry')}
                  </Button>
                </p>
              )}
              <SessionNotice />
              {regionBlocked && (
                <p
                  className="web3-region-notice"
                  role="alert"
                  data-notice="region"
                  data-code={chain.status === 'failed' ? chain.failure.code : undefined}
                >
                  {t('regionBlocked')}
                </p>
              )}
              <RegionContext.Provider value={regionBlocked}>
                <WalletGate>{children}</WalletGate>
              </RegionContext.Provider>
            </main>
            <nav className="mobile-doors web3-doors" data-obscures="bottom" aria-label={t('shellNavPhone')}>
              {PHONE.map((key) => {
                const item = NAV.find((entry) => entry.key === key)!;
                return isHiddenPath(item.href) ? null : (
                  <a key={key} href={item.href} aria-current={item.match(path) ? 'page' : undefined}>
                    <ShellIcon name={item.icon} />
                    {t(key)}
                  </a>
                );
              })}
              <a href="/more">
                <ShellIcon name="grid" />
                {t('nav_all')}
              </a>
            </nav>
          </div>
        </ToastProvider>
      </TooltipProvider>
    </HideBalancesProvider>
  );
}
