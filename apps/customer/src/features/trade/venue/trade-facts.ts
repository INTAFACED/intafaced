import { useMemo, useRef } from 'react';
import type { ProtectionView, VenueMarket, VenuePosition, VenueUp } from '../venue-api';
import { useVenueMode } from '../use-venue-mode';
import { feeBasis } from '../screen/futures/exit-figures';
import { withOwnRates } from '../screen/futures/own-rates';
import { useCrossAvailable } from '../screen/futures/use-cross-available';
import { evenPrice } from '../screen/futures/row-stop';
import type { TradeFacts } from '../screen/futures/typed-trade';
import { liveBest } from './live-updates';
import { useListingRead } from './live-listing';
import { VENUE_POLL_MS } from './poll';
import { useAccountPollMs, useVenueRead } from './shared-read';
import { useVenueApi } from './venue-words';

const FEE_TIER_POLL_MS = 60_000;
const FEE_TIER_RETRY_MS = 10_000;
/** As far back as the review itself looks for the fills that opened a position. */
const OPENING_FILLS_MS = 90 * 86_400_000;
const OPENING_FILLS_POLL_MS = 60_000;

const NO_MARGIN: Pick<VenueMarket, 'marginModes' | 'listedBy'> = { marginModes: [], listedBy: { known: false } };

const feesKnown = (market: VenueMarket) => market.makerFeeBps.known && market.takerFeeBps.known;

/** The account's own rates, where the exchange's list of markets doesn't name them. */
function useOwnTier(owner: string | null, status: VenueUp | null, needed: boolean) {
  const venue = useVenueApi();
  const needs = owner !== null && status !== null && needed;
  const venueId = status?.venue.id;
  const tier = useVenueRead(
    (signal) => venue.feeTier(owner ?? '', signal, venueId),
    needs ? `acct-tier:${venueId}:${owner}` : null,
    FEE_TIER_POLL_MS,
    undefined,
    FEE_TIER_RETRY_MS,
  );
  return {
    own: tier.data?.value.account?.perpetual ?? null,
    reads: needs && tier.data === null && tier.failure === null,
    failed: needs && tier.data === null && tier.failure !== null,
  };
}

/**
 * What the ticket sizes an order with, read for one market while a trade is being typed elsewhere. The reads are the desk's own, by the
 * same names, so on the desk they cost nothing more. Null: it could not be read. Nothing is worked out from a part of it. Only the
 * leverage isn't waited for: without it the figures stand, and nobody says that a stop comes before the liquidation.
 */
export function useTradeFacts(
  symbol: string | null,
  owner: string | null,
  positions: readonly VenuePosition[] | null,
): (asked: string) => TradeFacts | 'reading' | null {
  const venue = useVenueApi();
  const mode = useVenueMode(symbol === null);
  const status = mode.mode === 'on' && mode.status.available ? mode.status : null;
  const listing = useListingRead(symbol !== null);
  const market = listing.data?.value.find((one) => one.symbol === symbol) ?? null;
  const tier = useOwnTier(owner, status, market !== null && !feesKnown(market));
  const best = useVenueRead(
    (signal) => venue.bestPrices(symbol ?? '', signal),
    symbol === null ? null : `best:${symbol}`,
    VENUE_POLL_MS,
    symbol === null ? undefined : liveBest(symbol),
  );
  const held = positions?.find((one) => one.symbol === symbol);
  const accountPollMs = useAccountPollMs(owner);
  const setHere = useVenueRead(
    (signal) => venue.leverage(owner ?? '', symbol ?? '', signal),
    symbol === null || owner === null ? null : `lev:${owner}:${symbol}`,
    accountPollMs,
    undefined,
    VENUE_POLL_MS,
  );
  const inUse = held ?? setHere.data?.value ?? undefined;
  const cross = useCrossAvailable(market ?? NO_MARGIN, {
    owner: owner ?? '',
    wanted: owner !== null && inUse?.marginMode === 'cross',
    heldNow: positions,
  });
  const facts = useMemo((): TradeFacts | 'reading' | null => {
    const failed =
      mode.mode === 'off' || (listing.data === null && listing.failure !== null) || (best.data === null && best.failure !== null);
    if (failed || tier.failed) return null;
    if (!status || listing.data === null || best.data === null || tier.reads) return 'reading';
    const priced = market && withOwnRates([market], tier.own)[0];
    if (!priced) return null;
    return {
      market: priced,
      builderBps: status.builder?.feeBps ?? null,
      feesUnread: false,
      book: { bid: best.data.value.bid, ask: best.data.value.ask },
      slippageCapBps: best.data.slippageCapBps.known ? best.data.slippageCapBps.value : null,
      margin: inUse ? { inUse, held, crossAvailable: cross.free } : null,
    };
  }, [mode.mode, status, listing, best, tier.failed, tier.reads, tier.own, market, inUse, held, cross.free]);
  return (asked) => (asked === symbol ? facts : null);
}

/** `even`: the price where a stop gives back what the trade cost. Null: its fees can't be told, and only the exchange's review can say. */
export interface EntryStopFacts {
  readonly market: VenueMarket;
  readonly even: string | null;
}

/**
 * Where a stop at the entry with its fees would stand, for any position of this account, worked out as the desk does it on a position's
 * row. No owner: nothing is read. Null: it could not be read.
 */
/** The stops and targets we placed ourselves, the only ones that can be cancelled from here. Null until they are read. */
export function useOwnExits(owner: string | null): readonly ProtectionView[] | null {
  const venue = useVenueApi();
  const pollMs = useAccountPollMs(owner);
  const read = useVenueRead(
    (signal) => (owner ? venue.protections(owner, signal) : Promise.resolve(null)),
    owner ? `protections:${owner}` : null,
    pollMs,
    undefined,
    VENUE_POLL_MS,
  );
  return read.data?.protections ?? null;
}

export function useEntryStops(owner: string | null): (position: VenuePosition) => EntryStopFacts | 'reading' | null {
  const venue = useVenueApi();
  const mode = useVenueMode(owner === null);
  const status = mode.mode === 'on' && mode.status.available ? mode.status : null;
  const listing = useListingRead(owner !== null);
  const perps = listing.data?.value.filter((one) => one.kind === 'perpetual') ?? null;
  const tier = useOwnTier(owner, status, perps?.some((one) => !feesKnown(one)) === true);
  const since = useRef(new Date(Date.now() - OPENING_FILLS_MS).toISOString()).current;
  const fills = useVenueRead(
    (signal) => venue.fills(owner ?? '', since, signal),
    owner === null ? null : `opening-fills:${owner}`,
    OPENING_FILLS_POLL_MS,
  );
  return (position) => {
    if (owner === null || mode.mode === 'off' || (perps === null && listing.failure !== null)) return null;
    if (!status || perps === null || tier.reads || (fills.data === null && fills.failure === null)) return 'reading';
    const listed = perps.find((one) => one.symbol === position.symbol);
    const market = listed && withOwnRates([listed], tier.own)[0];
    if (!market) return null;
    const basis = fills.data && feeBasis(position, fills.data.value, market, status);
    return { market, even: evenPrice(position, basis, market.tickSize) };
  };
}
