import { useMemo, useState } from 'react';
import { betaRooms } from '../../../../app/beta-volt';
import { consumeMenuSpotNavigation, defaultDeskPair } from '../../../../app/navigation';
import { useResource } from '../../../../shared/resource';
import { useWhenSet } from '../../../../shared/outside';
import { navigate } from '../../../../app/location';
import type { VenueTickerRow } from '@intafaced/contracts/trade-venue-door';
import type { VenueMode } from '../../use-venue-mode';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { DeskTemplate } from '@intafaced/ui/lit/templates';
import { useAppProduct } from '@intafaced/ui/product';
import { useVenueMarketStates, useVenueTickers } from '../../../../data';
import { VenueFrame, VenueOwnerContext, useOwner, useVenueApi } from '../../venue/VenueKit';
import { UnverifiedContext, publicMarkets } from '../../venue/public-reads';
import { useLiveListing } from '../../venue/live-listing';
import { SessionLeaveGuard } from '../../venue/SessionOffer';
import { DeskSessionProvider } from '../../venue/VenueSession';
import { venueCopy } from '../../venue/venue-copy';
import { deskCopy } from './copy';
import { venueMarketNamed } from './venue-market-named';
import { previewMayAnswerLater, previewRetryDelayMs } from './preview-retry';
import { KYC_REQUIRED } from './venue-access';
import { VenueSpotDesk } from './VenueSpotDesk';
import { VenueVerifyDesk } from './VenueVerifyDesk';
import type { DeskFrame } from '../futures/desk-parts';
import { PerpsFrame } from '../perps/PerpsFrame';
import { DeskShell } from '../perps/DeskShell';

const summitDeskFrame: DeskFrame = (parts) => <PerpsFrame {...parts} starter="summit" />;

const venueSymbolOf = (pair: string) => pair.replace(/[/_]/g, '-').toUpperCase();

function venueSpotOpen(market: Pick<VenueMarket, 'status' | 'listing'>): boolean {
  if (market.listing?.delisted || (market.listing && market.listing.routing !== 'show')) return false;
  return market.status == null || market.status === 'trading' || market.status === 'limit_only';
}

export function pickVenueSpotMarket<M extends Pick<VenueMarket, 'kind' | 'symbol' | 'baseAsset' | 'status' | 'listing'>>(
  markets: readonly M[],
  symbol: string,
  fromMenu = false,
): M | undefined {
  const spot = markets.filter((m) => m.kind === 'spot');
  const exact = venueMarketNamed(spot, symbol);
  if (!fromMenu || symbol !== defaultDeskPair) return exact;
  const open = spot.filter(venueSpotOpen);
  const base = defaultDeskPair.split('-')[0];
  const pick = (from: readonly M[]) => from.find((m) => m.symbol === symbol) ?? from.find((m) => m.baseAsset === base) ?? from[0];
  return pick(open) ?? pick(spot);
}

export function settledAddress(
  market: Pick<VenueMarket, 'symbol'> | undefined,
  symbol: string,
  search: string,
  bare = false,
): string | null {
  return market && (bare || market.symbol.toUpperCase() !== symbol.toUpperCase()) ? `/trade/spot/${market.symbol}${search}` : null;
}

export function spotGateChoice(
  available: boolean,
  markets: { status: 'loading' } | { status: 'failed'; code?: string } | { status: 'ready'; listed: boolean },
): 'loading' | 'today' | 'down' | 'verify' | 'venue' {
  if (!available) return 'down';
  if (markets.status === 'loading') return 'loading';
  if (markets.status === 'failed') return markets.code === KYC_REQUIRED ? 'verify' : 'down';
  return markets.listed ? 'venue' : 'today';
}

function SpotDeskSession({ status, children }: { status: VenueUp; children: React.ReactNode }) {
  const owner = useOwner();
  const desktop = useAppProduct() === 'desktop';
  return (
    <DeskSessionProvider owner={owner} status={status}>
      {desktop ? <SessionLeaveGuard /> : null}
      {children}
    </DeskSessionProvider>
  );
}

function SpotDeskLoading() {
  const v = venueCopy.useCopy().t;
  const d = deskCopy.useCopy().t;
  return (
    <div data-testid="if-desk" data-venue="on">
      <DeskTemplate
        title={d('Spot desk')}
        description={v('Reading markets')}
        mode="pro"
        state={{ kind: 'loading' }}
        instrument={null}
        chart={null}
        ticket={null}
      />
    </div>
  );
}

const LEAST_FIGURES = 5;

function figuresQuoted(row: VenueTickerRow | undefined): number {
  const prices = [row?.last, row?.bid, row?.ask, row?.high, row?.low].flatMap((price) => (price ? [price] : []));
  const figures = prices.map(
    (price) => (price.includes('.') ? price.replace(/0+$/, '') : price).replace('.', '').replace(/^0+/, '').length,
  );
  return Math.max(LEAST_FIGURES, ...figures);
}

const ORDER_FORM = { orderTypes: ['limit', 'market'], timeInForce: ['GTC', 'IOC', 'ALO'] } satisfies Partial<VenueMarket>;

function UnverifiedSpotDesk({
  status,
  symbol,
  fromMenu,
  addressOf,
}: {
  status: VenueUp;
  symbol: string;
  fromMenu: boolean;
  addressOf: (market: VenueMarket | undefined) => string | null;
}) {
  const states = useVenueMarketStates();
  const tickers = useVenueTickers();
  const listed = states.status === 'ready' ? states.data : null;
  const prices = tickers.status === 'ready' ? tickers.data : null;
  const markets = useMemo(
    () =>
      listed
        ? publicMarkets(listed, prices).map((m) =>
            m.kind === 'spot' ? { ...m, ...ORDER_FORM, priceSignificantFigures: figuresQuoted(prices?.value[m.symbol]) } : m,
          )
        : [],
    [listed, prices],
  );
  const market = pickVenueSpotMarket(markets, symbol, fromMenu);
  useWhenSet(addressOf(market), (to) => navigate(to, true));
  if (states.status === 'loading') return <SpotDeskLoading />;
  if (!market) return <VenueVerifyDesk status={status} symbol={symbol} />;
  return (
    <VenueOwnerContext.Provider value={null}>
      <UnverifiedContext.Provider value="verify">
        <SpotWorkspace status={status}>
          {() => <VenueSpotDesk status={status} market={market} markets={markets} frame={summitDeskFrame} />}
        </SpotWorkspace>
      </UnverifiedContext.Provider>
    </VenueOwnerContext.Provider>
  );
}

function SpotWorkspace({ status, children }: { status: VenueUp; children: () => React.ReactNode }) {
  return (
    <SpotDeskSession status={status}>
      <DeskShell list="spot">{children}</DeskShell>
    </SpotDeskSession>
  );
}

function LiveSpotDesk({ status, opened, listing }: { status: VenueUp; opened: VenueMarket; listing: readonly VenueMarket[] }) {
  const markets = useLiveListing().listing ?? listing;
  const market = venueMarketNamed(
    markets.filter((m) => m.kind === 'spot'),
    opened.symbol,
  );
  return <VenueSpotDesk status={status} market={market ?? opened} markets={markets} frame={summitDeskFrame} />;
}

export function VenueSpotGate({
  mode,
  pair,
  bare = false,
  search = '',
  fallback,
}: {
  mode: Extract<VenueMode, { mode: 'on' }>;
  pair: string;
  bare?: boolean;
  search?: string;
  fallback: React.ReactNode;
}) {
  const v = venueCopy.useCopy().t;
  const d = deskCopy.useCopy().t;
  const venue = useVenueApi();
  const desktop = useAppProduct() === 'desktop';
  const markets = useResource(
    (signal) => venue.markets(signal),
    'venue-markets',
    (failure, attempt) => (previewMayAnswerLater(failure) ? previewRetryDelayMs(failure, attempt) : null),
  );
  const symbol = venueSymbolOf(pair);
  const [fromMenu] = useState(() => consumeMenuSpotNavigation() || bare);
  const r = markets.resource;
  const market = r.status === 'ready' ? pickVenueSpotMarket(r.data.value, symbol, fromMenu) : undefined;
  useWhenSet(settledAddress(market, symbol, search, bare), (to) => navigate(to, true));
  const choice = spotGateChoice(
    mode.status.available,
    r.status === 'ready'
      ? { status: 'ready', listed: market !== undefined }
      : r.status === 'failed'
        ? { status: 'failed', code: r.failure.code }
        : { status: 'loading' },
  );
  if (choice === 'today') return betaRooms() ? <MissingSpotMarket /> : <>{fallback}</>;
  if (choice === 'verify' && mode.status.available)
    return (
      <VenueFrame mode={mode}>
        {desktop ? (
          <UnverifiedSpotDesk
            status={mode.status}
            symbol={symbol}
            fromMenu={fromMenu}
            addressOf={(listed) => settledAddress(listed, symbol, search, bare)}
          />
        ) : (
          <VenueVerifyDesk status={mode.status} symbol={symbol} />
        )}
      </VenueFrame>
    );
  if (choice === 'loading') return <SpotDeskLoading />;
  if (choice === 'down' || !market || !mode.status.available) {
    const failure = r.status === 'failed' ? r.failure : null;
    const body = !mode.status.available
      ? v('Venue unavailable', { detail: mode.status.refusal.detail })
      : failure
        ? failure.code === 'trade.venue.venue_down'
          ? v('Venue down', { venue: mode.status.venue.displayName })
          : v('Read failed', { detail: failure.message })
        : '';
    return (
      <div data-testid="if-desk" data-venue="on">
        <DeskTemplate
          title={d('Spot desk')}
          mode="pro"
          state={{
            kind: 'refused',
            refusal: {
              variant: 'unreachable',
              title: d('Couldn’t load this market'),
              body,
              ...(failure?.code === 'trade.venue.venue_down' && mode.status.available
                ? { action: { label: v('Try again'), href: location.pathname + location.search, onPress: markets.reload } }
                : {}),
            },
          }}
          instrument={null}
          chart={null}
          ticket={null}
        />
      </div>
    );
  }
  const up = mode.status;
  return (
    <VenueFrame mode={mode}>
      <SpotWorkspace status={up}>
        {() => <LiveSpotDesk status={up} opened={market} listing={r.status === 'ready' ? r.data.value : [market]} />}
      </SpotWorkspace>
    </VenueFrame>
  );
}

export function MissingSpotMarket() {
  const { t } = deskCopy.useCopy();
  return (
    <div data-testid="if-desk">
      <DeskTemplate
        title={t('Spot desk')}
        mode="pro"
        state={{
          kind: 'empty',
          title: t('Market not found title'),
          body: t('Market not found body'),
          action: { label: t('See all markets'), href: '/trade' },
        }}
        instrument={undefined}
        chart={undefined}
        ticket={undefined}
      />
    </div>
  );
}
