import { useState } from 'react';
import { consumeMenuSpotNavigation, defaultDeskPair } from '../../../app/navigation';
import { useResource } from '../../../shared/resource';
import { useWhenSet } from '../../../shared/outside';
import { navigate } from '../../../app/location';
import type { VenueMode } from '../../../features/trade/use-venue-mode';
import type { VenueMarket, VenueUp } from '../../../features/trade/venue-api';
import { DeskTemplate } from '@intafaced/ui/lit/templates';
import { VenueFrame, useOwner, useVenueApi } from '../../../features/trade/venue/VenueKit';
import { DeskSessionProvider } from '../../../features/trade/venue/VenueSession';
import { venueCopy } from '../../../features/trade/venue/venue-copy';
import { deskCopy } from './copy';
import { venueMarketNamed } from './market';
import { KYC_REQUIRED } from './venue-access';
import { VenueSpotDesk } from './VenueSpotDesk';
import { VenueVerifyDesk } from './VenueVerifyDesk';
// The frame first, so the shell's touch.css comes after every sheet the frame loads and its phone press areas win.
import { PerpsFrame } from '../perps/PerpsFrame';
import { DeskShell } from '../perps/DeskShell';

/** The desk's own symbol form ("BTC-USDC"), whichever way the address writes it. */
const venueSymbolOf = (pair: string) => pair.replace(/[/_]/g, '-').toUpperCase();

/**
 * Whether the venue lists `market` open to trade: our listing neither delisted nor stopped or close-only, and the venue's
 * own state trading or limit-only (or not reported).
 */
function venueSpotOpen(market: Pick<VenueMarket, 'status' | 'listing'>): boolean {
  if (market.listing?.delisted || (market.listing && market.listing.routing !== 'show')) return false;
  return market.status == null || market.status === 'trading' || market.status === 'limit_only';
}

/**
 * Picks the venue spot market for `symbol`. Exact matches always win on an explicit `/trade/spot/*` address, so custodial
 * pairs stay reachable. When opened from a generic menu link (`Trade › Spot` or phone Pro `Trade` tab on the default desk
 * pair `BTC-USDT`), resolves to a spot market the venue lists open: the exact one, else one on the same base asset, else
 * its first open spot market; never a delisted one while an open one is listed; with none open, the same
 * order over every listed spot market.
 */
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

/**
 * The address the desk settles on for `market`, keeping the query: when a menu link resolved it to another pair, or the
 * desk was opened on its bare address (`/trade/spot`, which names no pair); else null.
 */
export function settledAddress(
  market: Pick<VenueMarket, 'symbol'> | undefined,
  symbol: string,
  search: string,
  bare = false,
): string | null {
  return market && (bare || market.symbol.toUpperCase() !== symbol.toUpperCase()) ? `/trade/spot/${market.symbol}${search}` : null;
}

/**
 * The spot page in venue mode: loading, the new desk's "not on the venue" state for a pair the venue doesn't list (never
 * today's custodial desk), the Verify desk, the venue's notice when its markets can't be read, else the venue desk
 * in the new desk's shell and frame (as Futures).
 */
export function spotGateChoice(
  available: boolean,
  markets: { status: 'loading' } | { status: 'failed'; code?: string } | { status: 'ready'; listed: boolean },
): 'loading' | 'unlisted' | 'down' | 'verify' | 'venue' {
  if (!available) return 'down';
  if (markets.status === 'loading') return 'loading';
  if (markets.status === 'failed') return markets.code === KYC_REQUIRED ? 'verify' : 'down';
  return markets.listed ? 'venue' : 'unlisted';
}

/**
 * The spot desk's trading session, for the wallet the desk's own frame connects: the owner is read inside `VenueFrame`,
 * whose wallet it is, so on a venue whose orders a session key signs the desk offers the session and signs with it.
 */
function SpotDeskSession({ status, children }: { status: VenueUp; children: React.ReactNode }) {
  const owner = useOwner();
  return (
    <DeskSessionProvider owner={owner} status={status}>
      {children}
    </DeskSessionProvider>
  );
}

/**
 * The spot desk in venue mode: on when `/venue/status` says the door is on and the venue lists this pair as spot. `bare`,
 * the desk's address named no pair (`/trade/spot`): it picks a pair the venue lists, as a generic menu link does.
 */
export function VenueSpotGate({
  mode,
  pair,
  bare = false,
  search = '',
}: {
  mode: Extract<VenueMode, { mode: 'on' }>;
  pair: string;
  bare?: boolean;
  search?: string;
}) {
  const v = venueCopy.useCopy().t;
  const d = deskCopy.useCopy().t;
  const venue = useVenueApi();
  const markets = useResource((signal) => venue.markets(signal), 'venue-markets');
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
  if (choice === 'unlisted' && r.status === 'ready') {
    // A pair the venue doesn't list: the new desk's own empty state, with a way to a pair it lists open; never today's
    // custodial desk, which could take a custodial order.
    const listed = pickVenueSpotMarket(r.data.value, defaultDeskPair, true);
    return (
      <div data-testid="if-desk" data-venue="on" data-unlisted={symbol}>
        <DeskTemplate
          title={d('Spot desk')}
          mode="pro"
          state={{
            kind: 'empty',
            title: d('Not on venue title', { pair: symbol }),
            body: d('Not on venue body', { pair: symbol }),
            action: listed
              ? { label: d('Open listed pair', { pair: listed.symbol }), href: `/trade/spot/${listed.symbol}` }
              : { label: d('See all markets'), href: '/trade' },
          }}
          instrument={null}
          chart={null}
          ticket={null}
        />
      </div>
    );
  }
  if (choice === 'verify' && mode.status.available)
    return (
      <VenueFrame mode={mode}>
        <VenueVerifyDesk status={mode.status} symbol={market?.symbol ?? symbol} />
      </VenueFrame>
    );
  if (choice === 'loading') {
    // The venue's markets are still being read: the desk's own loading state, with the words it reads them in.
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
  if (choice === 'down' || !market || !mode.status.available) {
    // The venue is off, or its markets can't be read: the whole desk is that refusal, in the venue's own words.
    const failure = r.status === 'failed' ? r.failure : null;
    const body = !mode.status.available
      ? v('Venue unavailable', { detail: mode.status.refusal.detail })
      : failure
        ? failure.code === 'trade.venue.venue_down'
          ? v('Venue down', { venue: mode.status.venue.displayName, detail: failure.message })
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
      {/* A venue whose orders a trading session's key signs (status `tradesSignedBy`): the desk signs with this tab's key. */}
      <SpotDeskSession status={up}>
        <DeskShell list="spot">
          {() => <VenueSpotDesk status={up} market={market} markets={r.status === 'ready' ? r.data.value : [market]} frame={PerpsFrame} />}
        </DeskShell>
      </SpotDeskSession>
    </VenueFrame>
  );
}
