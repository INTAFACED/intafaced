import { Suspense, useMemo, type ReactNode } from 'react';
import { Skel } from '@intafaced/ui/app';
import { usePreferences } from '../../../shared/preferences';
import { GUEST_ACCOUNT, MarketAccountContext, type AccountHolding, type MarketAccount } from '../../../shared/market-account';
import { useSession } from '../../session';
import { PortfolioTicket } from '../../trade';
import { ConnectCard, StandingScope, useHomeOwner, useHomeStanding, useHomeStart, useLaunchVenue } from './HomeStanding';
import { useOpenPositionsRead } from './HomeRail';
import { commandCopy } from './command-copy';
import { isHiddenPath, moneyUnitOf, useHomePortfolio } from './deps';
import '@intafaced/ui/app/parts-home.css';

export default function MarketAccountScope({ children }: { children: ReactNode }) {
  const { userId } = useSession();
  if (!userId) return <MarketAccountContext.Provider value={GUEST_ACCOUNT}>{children}</MarketAccountContext.Provider>;
  return <Signed>{children}</Signed>;
}

function Signed({ children }: { children: ReactNode }) {
  const launch = useLaunchVenue();
  return (
    <StandingScope status={launch}>
      <Read launch={launch}>{children}</Read>
    </StandingScope>
  );
}

function Read({ launch, children }: { launch: ReturnType<typeof useLaunchVenue>; children: ReactNode }) {
  const { t } = commandCopy.useCopy();
  const { displayCurrency, hideBalances } = usePreferences();
  const { userId, session } = useSession();
  const bank = useHomePortfolio(moneyUnitOf(displayCurrency));
  const standing = useHomeStanding();
  const owner = useHomeOwner();
  const start = useHomeStart();
  const open = useOpenPositionsRead(true);
  const account = useMemo((): MarketAccount => {
    const valuation = standing?.valuation ?? null;
    const banked = !launch && bank.status === 'ready' ? bank.data : null;
    const partial =
      !!standing && (standing.reading || standing.unread.length > 0 || standing.parts.some((part) => part.missing.length > 0));
    const holdings: AccountHolding[] = launch
      ? (valuation?.rows ?? []).map((row) => ({
          asset: row.asset,
          amount: row.amount,
          usdValue: row.usdValue,
          usdChange24h: row.usdChange24h,
          priceUsd: row.priceUsd,
          changeRatio: row.changeRatio,
        }))
      : (banked?.holdings ?? []).map((row) => ({
          asset: row.asset,
          amount: row.total,
          usdValue: row.usdValue,
          usdChange24h: row.usdChange24h,
          priceUsd: row.priceUsd ?? null,
          changeRatio: row.changeRatio ?? null,
        }));
    const positions = open.status !== 'ready' ? null : owner ? open.data.active : launch || open.data.wallets ? null : [];
    const ticket =
      launch && owner && !hideBalances && !isHiddenPath('/trade/buy')
        ? (asset: string, view: Parameters<NonNullable<MarketAccount['ticket']>>[1], fallback: ReactNode) => (
            <Suspense fallback={<Skel rows={3} label={t('Trade')} />}>
              <PortfolioTicket key={owner + ':' + asset} view={view} asset={asset} owner={owner} status={launch} fallback={fallback} />
            </Suspense>
          )
        : null;
    return {
      state: start.state,
      hidden: hideBalances,
      complete: launch ? !!valuation && !partial : !!banked || bank.status === 'empty',
      holdings,
      positions,
      totalUsd: launch ? (standing?.totalUsd ?? null) : (banked?.totalUsd ?? null),
      change24hUsd: launch ? (valuation?.change24hUsd ?? null) : (banked?.change24hUsd ?? null),
      unpriced: standing?.unpriced ?? banked?.unpriced ?? [],
      scope: JSON.stringify([userId, session?.subAccountId, owner, launch?.chainId]),
      connect: start.connect ? <ConnectCard /> : null,
      ticket,
    };
  }, [standing, launch, bank, open, owner, hideBalances, start.state, start.connect, userId, session?.subAccountId, t]);
  return <MarketAccountContext.Provider value={account}>{children}</MarketAccountContext.Provider>;
}
