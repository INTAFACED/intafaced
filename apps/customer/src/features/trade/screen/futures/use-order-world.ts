import { useRef } from 'react';
import { useVenueMode } from '../../use-venue-mode';
import { useListingRead } from '../../venue/live-listing';
import { useVenueBest } from '../../venue/live-reads';
import { useWithPublicTiers } from '../../venue/public-figures';
import { useVenueRead } from '../../venue/shared-read';
import { useVenueAccount, useVenueApi, VENUE_POLL_MS } from '../../venue/VenueKit';
import { leverageTimes, type VenueMarket } from '../../venue-api';
import { slippageLimit } from '../desk/venue-desk';
import type { OrderWorld } from './asked-order';
import { leverageDraftOf } from './leverage-draft';
import { freeFor, ticketFigures } from './ticket-figures';
import { useCrossAvailable } from './use-cross-available';
import { useOwnRates } from './use-own-rates';

const EQUITY_POLL_MS = 60_000;
const NO_MARKET: VenueMarket = {
  symbol: '',
  kind: 'perpetual',
  baseAsset: '',
  quoteAsset: '',
  orderTypes: [],
  timeInForce: [],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: '1',
  lotSize: '1',
  makerFeeBps: { known: false },
  takerFeeBps: { known: false },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: false },
  mark: { known: false },
  funding: { known: false },
};

export interface OrderAsked {
  readonly symbol: string;
  readonly leverage?: number;
  readonly equity: boolean;
}

export function useOrderWorld(asked: OrderAsked | null, owner: string | null): (OrderWorld & { readonly asOf: string | null }) | null {
  const venue = useVenueApi();
  const everAsked = useRef(false);
  if (asked) everAsked.current = true;
  const mode = useVenueMode(!everAsked.current);
  const status = mode.mode === 'on' && mode.status.available ? mode.status : null;
  const listing = useListingRead(asked === null);
  const listed = asked && (listing.data?.value.find((one) => one.symbol === asked.symbol) ?? null);
  const trader = listed ? owner : null;
  const { perps, feeWait } = useOwnRates(listed ? [listed] : [], trader, status?.venue.id ?? '');
  const market = useWithPublicTiers(perps[0] ?? NO_MARKET);
  const best = useVenueBest(market.symbol);
  const account = useVenueAccount(trader, { positions: true });
  const set = useVenueRead(
    (signal) => (trader ? venue.leverage(trader, market.symbol, signal) : Promise.resolve(null)),
    trader ? `lev:${trader}:${market.symbol}` : null,
    VENUE_POLL_MS,
  );
  const summary = useVenueRead(
    (signal) => (trader ? venue.accountSummary(trader, signal) : Promise.resolve(null)),
    trader && asked?.equity ? `perps-account-summary:${trader}` : null,
    EQUITY_POLL_MS,
  );
  const protections = useVenueRead(
    (signal) => (trader ? venue.protections(trader, signal) : Promise.resolve(null)),
    trader ? `protections:${trader}` : null,
    VENUE_POLL_MS,
  );
  const positions = account.positions.data?.value;
  const held = positions?.find((one) => one.symbol === market.symbol);
  const inForce = held ?? set.data?.value ?? undefined;
  const typed = { times: asked?.leverage ? String(asked.leverage) : null, mode: null };
  const inUse = leverageDraftOf(market, set.data?.value ?? null, set.data !== null || trader === null, typed).unsignedSetting ?? inForce;
  const { free: crossAvailable } = useCrossAvailable(market, {
    owner: trader ?? '',
    wanted: trader !== null && inUse?.marginMode === 'cross',
    heldNow: positions,
  });
  if (!listed || !status || !best.data) return null;
  const quotes = best.data.value;
  const cap = best.data.slippageCapBps;
  const bound = (side: 'buy' | 'sell') => (cap.known ? slippageLimit(side, quotes, cap.value, market.tickSize) : null);
  return {
    market,
    quotes,
    bound: { buy: bound('buy'), sell: bound('sell') },
    figures: ticketFigures({
      market,
      quotes,
      builderFeeBps: status.builder?.feeBps ?? null,
      feeUnread: feeWait !== null,
      held,
      inUse,
      crossAvailable,
      free: freeFor(market, account.balances.data?.value ?? null),
      reduceOnly: false,
    }),
    equity: summary.data?.value.equity ?? null,
    connected: trader !== null,
    leverage: inUse ? leverageTimes(inUse.leverageBps) : null,
    leverageNow: inForce ? leverageTimes(inForce.leverageBps) : null,
    stops: {
      held: held ?? (trader !== null && positions === undefined ? 'unread' : 'none'),
      reads: { orders: account.openOrders.data?.value ?? null, protections: protections.data?.protections ?? null },
    },
    asOf: best.data.asOf,
  };
}
