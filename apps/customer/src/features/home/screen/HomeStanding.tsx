import { Suspense, createContext, useContext, useMemo, type ReactNode } from 'react';
import { networkLabel } from '../../protocol';
import { APP_CHAIN_ID } from '../../protocol';
import { WalletProvider } from '../../protocol';
import { useTradingAddress } from '../../trade';
import { WalletBar } from '../../trade';
import type { VenueUp } from '../../trade';
import { useVenueMode } from '../../trade';
import { usePreferences } from '../../../shared/preferences';
import { lazyRoom } from '../../../shared/lazy-room';
import { usePartnerStanding, useStanding } from '../../money';
import { StandingTotal, type DrawnFace } from '../../money';
import { standingCopy } from '../../money';
import { spendableFrom, type Spendable } from './pay-yourself';

const PayYourself = lazyRoom(() => import('./PayYourself'));

export function useLaunchVenue(): VenueUp | null {
  const venue = useVenueMode();
  return venue.mode === 'on' && venue.status.available ? venue.status : null;
}

type Read = {
  status: VenueUp;
  owner: string | null;
  standing?: ReturnType<typeof useStanding>;
};
const StandingContext = createContext<Read | null>(null);

export function StandingScope({ status, children }: { status: VenueUp | null; children: ReactNode }) {
  if (!status) return <>{children}</>;
  const chainId = status.chainId ?? APP_CHAIN_ID;
  return (
    <WalletProvider chainId={chainId} scope="home">
      <Owner status={status} chainId={chainId}>
        {children}
      </Owner>
    </WalletProvider>
  );
}

function Owner({ status, chainId, children }: { status: VenueUp; chainId: number; children: ReactNode }) {
  const owner = useTradingAddress();
  if (!owner) return <StandingContext.Provider value={{ status, owner: null }}>{children}</StandingContext.Provider>;
  return (
    <OwnerRead owner={owner} status={status} chainId={chainId}>
      {children}
    </OwnerRead>
  );
}

function OwnerRead({ owner, status, chainId, children }: { owner: string; status: VenueUp; chainId: number; children: ReactNode }) {
  const { displayCurrency } = usePreferences();
  const standing = useStanding(
    owner,
    chainId,
    { network: networkLabel(chainId).name, venue: status.venue.displayName, venueTest: status.test },
    displayCurrency === 'BTC' ? 'BTC' : 'USD',
  );
  return <StandingContext.Provider value={{ status, owner, standing }}>{children}</StandingContext.Provider>;
}

export function useHomeStanding(): ReturnType<typeof useStanding>['standing'] | null {
  return useContext(StandingContext)?.standing?.standing ?? null;
}

export function StandingFigure({
  hidden,
  pro = false,
  drawn,
  change,
}: {
  hidden: boolean;
  pro?: boolean;
  drawn?: DrawnFace;
  change?: ReactNode;
}) {
  const { t } = standingCopy.useCopy();
  const { displayCurrency } = usePreferences();
  const read = useContext(StandingContext);
  if (!read) return null;
  if (!read.owner || !read.standing)
    return (
      <>
        <PartnerBeforeWallet hidden={hidden} pro={pro} drawn={drawn} />
        <div data-testid="home-standing-connect" className="lt-stack">
          <p className="lt-hint">{t('Connect first')}</p>
          <WalletBar />
        </div>
      </>
    );
  return (
    <StandingTotal
      standing={read.standing.standing}
      pricesFailed={read.standing.pricesFailed}
      displayCurrency={displayCurrency}
      hidden={hidden}
      pro={pro}
      testId="home-standing"
      drawn={drawn}
      change={change}
    />
  );
}

export function useHomeSpendable(): Spendable | null {
  const read = useContext(StandingContext)?.standing;
  return useMemo(() => (read ? spendableFrom(read) : null), [read]);
}

export function StandingSpendable({ hidden, waiting = null }: { hidden: boolean; waiting?: ReactNode }) {
  const read = useContext(StandingContext);
  if (!read?.owner || !read.standing || hidden) return null;
  const { partner, venue, wallet } = read.standing;
  return (
    <Suspense fallback={waiting}>
      <PayYourself owner={read.owner} status={read.status} partner={partner} venue={venue} wallet={wallet} />
    </Suspense>
  );
}

export function HomeStanding({ status, hidden, pro = false }: { status: VenueUp; hidden: boolean; pro?: boolean }) {
  return (
    <StandingScope status={status}>
      <StandingFigure hidden={hidden} pro={pro} />
      <StandingSpendable hidden={hidden} />
    </StandingScope>
  );
}

function PartnerBeforeWallet({ hidden, pro, drawn }: { hidden: boolean; pro: boolean; drawn?: DrawnFace }) {
  const { displayCurrency } = usePreferences();
  const { partner, standing, pricesFailed } = usePartnerStanding(displayCurrency === 'BTC' ? 'BTC' : 'USD');
  if (partner.state === 'none' || partner.state === 'reading')
    return drawn ? (
      <div className="hm-where">
        {drawn.head(false)}
        {drawn.sheet(null)}
      </div>
    ) : null;
  return (
    <StandingTotal
      standing={standing}
      pricesFailed={pricesFailed}
      displayCurrency={displayCurrency}
      hidden={hidden}
      pro={pro}
      testId="home-standing-before-wallet"
      drawn={drawn}
    />
  );
}
