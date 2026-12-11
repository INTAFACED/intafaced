import { useMemo } from 'react';
import { Col, Grid, PageHead } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createProtocolApi } from '../api';
import type { ProtocolSnapshot } from '../blockers';
import { protocolCopy } from '../copy';
import { toSource } from '../volt/answer';
import { walletCopy } from './copy';
import { PortfolioPanel, usePortfolio } from './PortfolioPanel';
import {
  ConnectionPanel,
  KeysPanel,
  OwnWalletPanel,
  ProtectionPanel,
  ReceivePanel,
  WalletCard,
  WalletChoice,
  WalletSections,
} from './wallet-home-parts';
import { WalletPositions } from './WalletPositions';
import { useWallet } from './WalletProvider';

export function WalletHomeRoom() {
  const { language } = usePreferences();
  const { t, renderedLocale } = walletCopy.forLocale(language);
  const { t: tp } = protocolCopy.forLocale(language);
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const chain = useResource((signal) => api.chainStatus(signal), 'wallet-room:chain');
  const health = useResource((signal) => api.health(signal), 'wallet-room:health');
  const loading = { status: 'loading' as const };
  const snapshot: ProtocolSnapshot = { chain: toSource(chain), health: toSource(health), audit: loading, indexer: loading, dex: loading };
  const wallet = useWallet();
  const portfolio = usePortfolio();
  const connected = wallet.status === 'connected' && wallet.address && wallet.connected ? wallet.address : null;
  const positions = <PortfolioPanel portfolio={portfolio} positions={<WalletPositions />} />;
  return (
    <div lang={renderedLocale} data-route="wallet">
      <AppScope>
        <Grid>
          <PageHead title={t('title')} words={t('description')} aside={t('bannerLine')} lede={t('bannerLine')} />
          <Col span={12}>
            <WalletSections t={t} />
          </Col>
          {connected ? (
            <>
              <Col span={4}>
                <WalletCard wallet={wallet} portfolio={portfolio} t={t} />
              </Col>
              <Col span={8}>{positions}</Col>
              <Col span={4}>
                <ReceivePanel address={connected} t={t} />
              </Col>
              <Col span={4}>
                <ProtectionPanel t={t} />
              </Col>
              <Col span={4}>
                <KeysPanel snapshot={snapshot} t={t} tp={tp} />
              </Col>
              <Col span={8}>
                <ConnectionPanel wallet={wallet} t={t} />
              </Col>
              <Col span={4}>
                <OwnWalletPanel t={t} />
              </Col>
            </>
          ) : (
            <>
              <Col span={12}>
                <WalletChoice wallet={wallet} t={t} />
              </Col>
              <Col span={8}>{positions}</Col>
              <Col span={4} stack>
                <ProtectionPanel t={t} />
                <KeysPanel snapshot={snapshot} t={t} tp={tp} />
              </Col>
            </>
          )}
        </Grid>
      </AppScope>
    </div>
  );
}
