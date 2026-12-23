import { Suspense, createContext, useContext, useMemo, type ReactNode } from 'react';
import { Key } from '@intafaced/ui/app';
import { networkLabel } from '../../protocol';
import { APP_CHAIN_ID } from '../../protocol';
import { WalletProvider } from '../../protocol';
import { useOwnMadeWalletConnectedOnEveryDevice, useTradingAddress } from '../../trade';
import { WalletBar } from '../../trade';
import type { VenueUp } from '../../trade';
import { useVenueMode } from '../../trade';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { HeroNumber } from '../../../shared/hero-number';
import type { VerificationGap } from '../../../shared/verification-gap';
import { useSession } from '../../session';
import { lazyRoom } from '../../../shared/lazy-room';
import { noPartner, partlyRead, someUnread, usePartnerStanding, useStanding } from '../../money';
import { StandingTotal, type DrawnFace } from '../../money';
import { standingCopy } from '../../money';
import { commandCopy } from './command-copy';
import { spendableFrom, type Spendable } from './pay-yourself';
import { StepCard } from './StepCard';
import { tradingAccounts } from './trading-accounts';

const PayYourself = lazyRoom(() => import('./PayYourself'));

export function useLaunchVenue(): VenueUp | null {
  const venue = useVenueMode();
  return venue.mode === 'on' && venue.status.available ? venue.status : null;
}

type Read = {
  status: VenueUp;
  owner: string | null;
  standing?: ReturnType<typeof useStanding>;
  before?: { partner: ReturnType<typeof usePartnerStanding>; accounts: 'reading' | 'unread' | 'none' | 'held' };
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
  useOwnMadeWalletConnectedOnEveryDevice();
  const owner = useTradingAddress();
  if (!owner) return <NoOwnerRead status={status}>{children}</NoOwnerRead>;
  return (
    <OwnerRead owner={owner} status={status} chainId={chainId}>
      {children}
    </OwnerRead>
  );
}

function NoOwnerRead({ status, children }: { status: VenueUp; children: ReactNode }) {
  const { api, userId } = useSession();
  const { displayCurrency } = usePreferences();
  const partner = usePartnerStanding(displayCurrency === 'BTC' ? 'BTC' : 'USD');
  const { resource } = useResource((signal) => tradingAccounts(api, signal), `home-accounts:${userId}`);
  const accounts =
    resource.status === 'loading'
      ? ('reading' as const)
      : resource.status === 'failed'
        ? ('unread' as const)
        : resource.data.owners.length > 0
          ? ('held' as const)
          : resource.data.ownUnread
            ? ('unread' as const)
            : ('none' as const);
  return <StandingContext.Provider value={{ status, owner: null, before: { partner, accounts } }}>{children}</StandingContext.Provider>;
}

function OwnerRead({ owner, status, chainId, children }: { owner: string; status: VenueUp; chainId: number; children: ReactNode }) {
  const { displayCurrency } = usePreferences();
  const standing = useStanding(
    owner,
    chainId,
    {
      network: networkLabel(chainId).name,
      venue: status.venue.displayName,
      venueTest: status.test,
      deposit: status.deposit ?? null,
      withdrawalNetworks: status.withdrawalNetworks,
    },
    displayCurrency === 'BTC' ? 'BTC' : 'USD',
  );
  return <StandingContext.Provider value={{ status, owner, standing }}>{children}</StandingContext.Provider>;
}

export function useHomeStanding(): ReturnType<typeof useStanding>['standing'] | null {
  return useContext(StandingContext)?.standing?.standing ?? null;
}

interface HomeValuation {
  standing: ReturnType<typeof useStanding>['standing'];
  wallet: boolean;
  /** A balance is missing for now, so weights and exposure wait. */
  partial: boolean;
  /** A read failed. While it is still being read this is false, and no line says it failed. */
  unread: boolean;
  /** The spending account opens after verification, so the figures leave it out. */
  verify: boolean;
  /** The level it opens with, when the bank's gate named one. */
  needs?: VerificationGap['needs'];
}

const homeValuation = (read: Parameters<typeof partlyRead>[0], wallet: boolean): HomeValuation => ({
  standing: read.standing,
  wallet,
  partial: partlyRead(read),
  unread: someUnread(read),
  verify: read.partner.state === 'unread' && noPartner(read.partner),
  needs: read.partner.state === 'unread' ? read.partner.gap?.needs : undefined,
});

export function useHomeValuation(): HomeValuation | null {
  const read = useContext(StandingContext);
  if (read?.standing) return homeValuation(read.standing, true);
  if (read?.before) return homeValuation(read.before.partner, false);
  return null;
}

export const useHomeOwner = (): string | null => useContext(StandingContext)?.owner ?? null;

export function useHomeStart(): { state: 'reading' | 'new' | 'known'; connect: boolean } {
  const read = useContext(StandingContext);
  if (read?.standing) {
    const { standing, partner, networks } = read.standing;
    const answered = networks.every(({ asked, data, unlisted }) => !asked || (data?.ok && !unlisted && data.unread.length === 0));
    const nothing =
      answered &&
      standing.parts.every(
        (part) =>
          (part.state === 'read' && part.rows.length === 0 && part.missing.length === 0) || (part.id === 'partner' && noPartner(partner)),
      );
    const waiting = standing.reading && standing.totalUsd === null;
    return { state: nothing ? 'new' : waiting ? 'reading' : 'known', connect: false };
  }
  if (!read?.before) return { state: 'known', connect: false };
  const { accounts, partner } = read.before;
  if (accounts === 'reading' || partner.partner.state === 'reading') return { state: 'reading', connect: false };
  return { state: accounts === 'none' && noPartner(partner.partner) ? 'new' : 'known', connect: true };
}

export function ConnectKeys({ variant }: { variant: 'grey' | 'lime' }) {
  return (
    <WalletBar
      drawKey={(key) => (
        <Key key={key.id} variant={variant} href={key.href} disabled={key.busy} onClick={key.onPress}>
          {key.label}
        </Key>
      )}
    />
  );
}

export function ConnectCard() {
  const { t } = standingCopy.useCopy();
  const command = commandCopy.useCopy();
  return (
    <StepCard
      testId="home-standing-connect"
      icon="key"
      title={command.t('Connect your wallet')}
      sub={t('Connect first')}
      end={
        <span className="hm-connect app-label app-t2">
          <ConnectKeys variant="grey" />
        </span>
      }
    />
  );
}

export function StandingFigure({ hidden, drawn, change }: { hidden: boolean; drawn: DrawnFace; change?: ReactNode }) {
  const { displayCurrency } = usePreferences();
  const read = useContext(StandingContext);
  const { state } = useHomeStart();
  if (!read) return null;
  if (!read.standing) return <BeforeWallet read={read} hidden={hidden} drawn={drawn} state={state} />;
  return (
    <StandingTotal
      standing={read.standing.standing}
      pricesFailed={read.standing.pricesFailed}
      displayCurrency={displayCurrency}
      hidden={hidden}
      testId="home-standing"
      drawn={drawn}
      change={change}
      holdsNothing={state === 'new' && read.standing.standing.parts.every((part) => part.elsewhere.length === 0)}
    />
  );
}

export function useHomeSpendable(): Spendable | null {
  const read = useContext(StandingContext)?.standing;
  return useMemo(() => (read?.prices?.published && !read.pricesFailed ? spendableFrom(read) : null), [read]);
}

export function useHomeValuationUnavailable(): boolean {
  const standing = useContext(StandingContext)?.standing;
  return Boolean(standing && (standing.pricesFailed || standing.prices?.published === false));
}

export function StandingSpendable({ hidden, waiting = null }: { hidden: boolean; waiting?: ReactNode }) {
  const read = useContext(StandingContext);
  if (!read?.owner || !read.standing || hidden) return null;
  if (!read.standing.prices && !read.standing.pricesFailed) return waiting;
  const { partner, venue, networks } = read.standing;
  const valuationUnavailable = read.standing.pricesFailed || read.standing.prices?.published === false;
  return (
    <Suspense fallback={waiting}>
      <PayYourself
        owner={read.owner}
        status={read.status}
        partner={partner}
        venue={venue}
        networks={networks}
        valuationUnavailable={valuationUnavailable}
      />
    </Suspense>
  );
}

function BeforeWallet({
  read,
  hidden,
  drawn,
  state,
}: {
  read: Read;
  hidden: boolean;
  drawn: DrawnFace;
  state: ReturnType<typeof useHomeStart>['state'];
}) {
  const { displayCurrency } = usePreferences();
  if (!read.before) return null;
  const { partner, standing, pricesFailed } = read.before.partner;
  if (state !== 'known' || noPartner(partner))
    return (
      <div className="hm-where">
        {drawn.head(read.status.test)}
        <div data-testid="home-total" className="app-hero" aria-busy={state === 'reading' || undefined}>
          <HeroNumber value={null} unit="usd" hidden={hidden} />
        </div>
        {drawn.sheet(null)}
      </div>
    );
  return (
    <StandingTotal
      standing={standing}
      pricesFailed={pricesFailed}
      displayCurrency={displayCurrency}
      hidden={hidden}
      testId="home-standing-before-wallet"
      drawn={drawn}
    />
  );
}
