import { Col, Grid, PageHead } from '@intafaced/ui/app';
import { localeDateTime } from '@intafaced/i18n/display';
import { AppScope } from '../../../shared/app-system';
import { usePreferences } from '../../../shared/preferences';
import { walletCopy } from './copy';
import { PortfolioPanel, usePortfolio } from './PortfolioPanel';
import { WalletPositions } from './WalletPositions';
import { useWalletAddress } from './use-wallet-address';
import {
  ConnectedPanel,
  HowKept,
  InYourWallet,
  ProtectionPanel,
  ReceivePanel,
  RecentPanel,
  SpendingPanel,
  WalletCard,
  WalletChoice,
  WalletPreview,
  WalletSections,
} from './wallet-home-parts';
import { useWallet } from './WalletProvider';

export function WalletHomeRoom() {
  const { language } = usePreferences();
  const { t, renderedLocale } = walletCopy.forLocale(language);
  const wallet = useWallet();
  const view = useWalletAddress();
  const portfolio = usePortfolio();
  const read = portfolio.data
    ? t('homeRead', { time: localeDateTime(new Date(portfolio.data.asOf), { timeStyle: 'short' }, renderedLocale) })
    : undefined;
  const address = view.address;
  return (
    <div lang={renderedLocale} data-route="wallet" data-wallet-source={view.source ?? 'none'}>
      <AppScope>
        <Grid>
          <PageHead title={t('homeTitle')} words={t('homeLine')} aside={read} />
          <Col span={12}>
            <WalletSections t={t} />
          </Col>
          {address ? (
            <>
              <Col span={4}>
                <WalletCard view={view} portfolio={portfolio} t={t} />
              </Col>
              <Col span={8}>
                <InYourWallet address={address} portfolio={portfolio} t={t} locale={renderedLocale} />
              </Col>
              <Col span={4}>
                <ReceivePanel address={address} t={t} />
              </Col>
              <Col span={4}>
                <ProtectionPanel view={view} t={t} />
              </Col>
              <Col span={4}>
                <SpendingPanel t={t} />
              </Col>
              <Col span={8}>
                <ConnectedPanel wallet={wallet} address={address} t={t} locale={renderedLocale} />
              </Col>
              <Col span={4}>
                <RecentPanel address={address} t={t} locale={renderedLocale} />
              </Col>
              <Col span={12}>
                <PortfolioPanel portfolio={portfolio} positions={<WalletPositions />} />
              </Col>
            </>
          ) : (
            <>
              <Col span={12}>
                <WalletChoice wallet={wallet} t={t} />
              </Col>
              <Col span={8}>
                <WalletPreview t={t} />
              </Col>
              <Col span={4}>
                <HowKept t={t} />
              </Col>
            </>
          )}
        </Grid>
      </AppScope>
    </div>
  );
}
