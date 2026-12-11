import { z } from 'zod';
import { listingSchema } from '../../trade-api';
import { maintenanceOf, upcomingMaintenanceSchema, type MaintenanceWindowSoon } from '../../../../shared/market-maintenance';

export const deskListingSchema = listingSchema.extend({
  lifecycle: z.object({ state: z.string() }).passthrough().nullish(),
  upcomingMaintenance: upcomingMaintenanceSchema,
  nextSessionChange: z.object({ open: z.boolean(), timestamp: z.number() }).passthrough().nullish(),
  openingWindowEndsAt: z.string().datetime({ offset: true }).nullish(),
  zone: z.enum(['higher_risk']).nullish(),
  zoneOrderCap: z.string().nullish(),
  pairRules: z
    .object({ protection: z.object({ collar: z.string(), openOrdersPerMarket: z.string() }).passthrough() })
    .passthrough()
    .nullish(),
});
export type DeskListing = z.infer<typeof deskListingSchema>;

export interface DeskMarket {
  symbol: string;
  base: string;
  quote: string;
  tickSize: string;
  lotSize: string;
  minAmount: string | null;
  minCost: string | null;
  open: boolean;
  state: string | null;
  maintenance?: MaintenanceWindowSoon | null;
  band?: string | null;
  openOrderCap?: string | null;
  sessionShut?: boolean;
  opensAt?: number | null;
  openingWindowEndsAt?: number | null;
  zone?: 'higher_risk' | null;
  zoneOrderCap?: string | null;
}

const published = (value: string | undefined): string | null => (value && value !== 'not set' ? value : null);

export function toDeskMarket(listing: DeskListing): DeskMarket {
  const stateOpen = listing.lifecycle ? (DESK_MODES as readonly string[]).includes(listing.lifecycle.state) : true;
  return {
    symbol: listing.symbol,
    base: listing.base,
    quote: listing.quote,
    tickSize: listing.precision.price,
    lotSize: listing.precision.amount,
    minAmount: listing.limits.amount.min,
    minCost: listing.limits.cost.min,
    open: listing.orderable && listing.active && listing.sessionOpen && stateOpen,
    state: listing.lifecycle?.state?.trim() || null,
    maintenance: maintenanceOf(listing.upcomingMaintenance),
    band: published(listing.pairRules?.protection.collar),
    openOrderCap: published(listing.pairRules?.protection.openOrdersPerMarket),
    sessionShut: listing.sessionOpen === false,
    opensAt: listing.sessionOpen === false && listing.nextSessionChange?.open ? listing.nextSessionChange.timestamp : null,
    openingWindowEndsAt: listing.openingWindowEndsAt ? Date.parse(listing.openingWindowEndsAt) : null,
    zone: listing.zone ?? null,
    zoneOrderCap: listing.zone ? (listing.zoneOrderCap ?? null) : null,
  };
}

export const NAMED_MODES = ['OPEN', 'POST_ONLY', 'LIMIT_ONLY', 'CANCEL_ONLY', 'REDUCE_ONLY', 'HALTED'] as const;
export type NamedMode = (typeof NAMED_MODES)[number];

const DESK_MODES = ['OPEN', 'POST_ONLY', 'LIMIT_ONLY', 'CANCEL_ONLY'] as const;
export function flattenOn(market: Pick<DeskMarket, 'open' | 'state'>): boolean {
  return market.open && (market.state === null || market.state === 'OPEN' || market.state === 'LIMIT_ONLY');
}
const NO_NEW_ORDERS: ReadonlySet<string> = new Set(['CANCEL_ONLY', 'REDUCE_ONLY', 'HALTED']);

export type TradingMode =
  { kind: 'open' } | { kind: 'named'; mode: Exclude<NamedMode, 'OPEN'>; newOrders: boolean } | { kind: 'closed' } | { kind: 'unlisted' };
export function tradingMode(market: Pick<DeskMarket, 'open' | 'state'>): TradingMode {
  if (market.open && (market.state === null || market.state === 'OPEN')) return { kind: 'open' };
  if (market.state === null) return { kind: 'unlisted' };
  if (market.state !== 'OPEN' && (NAMED_MODES as readonly string[]).includes(market.state))
    return {
      kind: 'named',
      mode: market.state as Exclude<NamedMode, 'OPEN'>,
      newOrders: market.open && !NO_NEW_ORDERS.has(market.state),
    };
  return { kind: 'closed' };
}

export function toDeskMarkets(listings: readonly DeskListing[]): DeskMarket[] {
  return listings.filter((m) => m.spot && !m.paper).map(toDeskMarket);
}

export const pairOf = (symbol: string): string => symbol.replace('/', '-');

export function venueMarketNamed<M extends { symbol: string }>(markets: readonly M[], symbol: string | null): M | undefined {
  if (symbol === null) return undefined;
  const exact = markets.find((m) => m.symbol === symbol);
  if (exact) return exact;
  const wanted = symbol.toUpperCase();
  const alike = markets.filter((m) => m.symbol.toUpperCase() === wanted);
  return alike.length === 1 ? alike[0] : undefined;
}

export function findMarket(markets: readonly DeskMarket[], pair: string): DeskMarket | undefined {
  const wanted = pair.toUpperCase();
  return markets.find((m) => pairOf(m.symbol).toUpperCase() === wanted || m.symbol.toUpperCase() === wanted);
}
