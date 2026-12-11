import { Suspense, createContext, useContext, type ReactNode } from 'react';
import { Surface } from '@intafaced/ui/lit';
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
import { StandingTotal } from '../../money';
import { standingCopy } from '../../money';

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
  headline = false,
  change,
  foldLead,
}: {
  hidden: boolean;
  pro?: boolean;
  headline?: boolean;
  change?: ReactNode;
  foldLead?: ReactNode;
}) {
  const { t } = standingCopy.useCopy();
  const { displayCurrency } = usePreferences();
  const read = useContext(StandingContext);
  if (!read) return null;
  if (!read.owner || !read.standing)
    return (
      <>
        <PartnerBeforeWallet hidden={hidden} pro={pro} headline={headline} foldLead={foldLead} />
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
      face={headline ? 'headline' : 'full'}
      change={change}
      foldLead={foldLead}
    />
  );
}

export function StandingSpendable({ hidden, panel, fold = false }: { hidden: boolean; panel?: string; fold?: boolean }) {
  const read = useContext(StandingContext);
  if (!read?.owner || !read.standing || hidden) return null;
  const { partner, venue, wallet } = read.standing;
  const body = (
    <Suspense fallback={null}>
      <PayYourself owner={read.owner} status={read.status} partner={partner} venue={venue} wallet={wallet} fold={fold} />
    </Suspense>
  );
  return panel ? <Surface className={panel}>{body}</Surface> : body;
}

export function HomeStanding({ status, hidden, pro = false }: { status: VenueUp; hidden: boolean; pro?: boolean }) {
  return (
    <StandingScope status={status}>
      <StandingFigure hidden={hidden} pro={pro} />
      <StandingSpendable hidden={hidden} />
    </StandingScope>
  );
}

function PartnerBeforeWallet({
  hidden,
  pro,
  headline,
  foldLead,
}: {
  hidden: boolean;
  pro: boolean;
  headline: boolean;
  foldLead?: ReactNode;
}) {
  const { displayCurrency } = usePreferences();
  const { partner, standing, pricesFailed } = usePartnerStanding(displayCurrency === 'BTC' ? 'BTC' : 'USD');
  if (partner.state === 'none' || partner.state === 'reading') return null;
  return (
    <StandingTotal
      standing={standing}
      pricesFailed={pricesFailed}
      displayCurrency={displayCurrency}
      hidden={hidden}
      pro={pro}
      testId="home-standing-before-wallet"
      face={headline ? 'headline' : 'full'}
      foldLead={foldLead}
    />
  );
}
