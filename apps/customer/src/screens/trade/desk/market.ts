/**
 * The market the desk is on: its rules (tick, lot, minimums, fees) and whether it can be traded now.
 * Money fields stay decimal strings. Nothing here turns a price or amount into a JS number.
 */
import { z } from 'zod';
import { listingSchema } from '../../../features/trade/trade-api';
import { maintenanceOf, upcomingMaintenanceSchema, type MaintenanceWindowSoon } from '../../../shared/market-maintenance';

/** `/markets` row as the desk reads it: the existing trade schema plus the market state the data layer also reads. */
export const deskListingSchema = listingSchema.extend({
  lifecycle: z.object({ state: z.string() }).passthrough().nullish(),
  /** The nearest maintenance window svc-notify publishes for this market (J-cex-spot-14 #5). */
  upcomingMaintenance: upcomingMaintenanceSchema,
  /** When the session next opens or closes; read to say when a shut market opens (J-cex-spot-14 #6). */
  nextSessionChange: z.object({ open: z.boolean(), timestamp: z.number() }).passthrough().nullish(),
  /** A new listing's opening window end, while it is ahead (J-cex-spot-14 #7); null or absent when there is none. */
  openingWindowEndsAt: z.string().datetime({ offset: true }).nullish(),
  /** The higher-risk zone (J-cex-spot-14 #7) and its owner cap on one order's value; null outside the zone or unset. */
  zone: z.enum(['higher_risk']).nullish(),
  zoneOrderCap: z.string().nullish(),
  // The operator limits as published for the pair; "not set" where the owner published none.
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
  /** Smallest price step. Prices must be a whole multiple of it. */
  tickSize: string;
  /** Smallest amount step. Amounts must be a whole multiple of it. */
  lotSize: string;
  minAmount: string | null;
  /** Smallest order value in the quote asset. */
  minCost: string | null;
  /**
   * The form is on (listed, orderable, session open, and a mode this desk places in: OPEN, or a restricted mode whose
   * refusal the desk's own preview says in words before Confirm, as limit-only refuses a market order).
   */
  open: boolean;
  /** The listed lifecycle state (OPEN, POST_ONLY, HALTED ...), or null when the listing names none. */
  state: string | null;
  /** A maintenance window scheduled or under way for this market, or null when none is published (or none could be read). */
  maintenance?: MaintenanceWindowSoon | null;
  /** Price band as a fraction around the middle of the book ("0.1" is 10%); null when none is published. */
  band?: string | null;
  /** How many orders one account may have open here; null when none is published. */
  openOrderCap?: string | null;
  /** The market's session is shut now (J-cex-spot-14 #6): an order is refused and is not queued. */
  sessionShut?: boolean;
  /** Epoch ms the shut session next opens, or null when not known. */
  opensAt?: number | null;
  /** Epoch ms a new listing's opening window ends (J-cex-spot-14 #7): limit orders only until then; null when none. */
  openingWindowEndsAt?: number | null;
  /** In the higher-risk zone (J-cex-spot-14 #7): limit orders only, each worth at most `zoneOrderCap`. */
  zone?: 'higher_risk' | null;
  /** The zone's cap on one order's value in the quote asset, as a decimal string; null: unset, no order is taken. */
  zoneOrderCap?: string | null;
}

/** A published operator value, or null for "not set" (or no rules read at all): never a default. */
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

/**
 * The modes the desk keeps its form on in. Limit-only and post-only take some orders; cancel-only takes none, and the
 * form stays so the person is told why in words before Confirm (`trade.mode_cancel_only`), and open orders still cancel.
 */
export const DESK_MODES = ['OPEN', 'POST_ONLY', 'LIMIT_ONLY', 'CANCEL_ONLY'] as const;
/**
 * Whether the desk offers Flatten (a market close): OPEN, or limit-only, whose allowed actions keep CLOSE. Post-only and
 * cancel-only refuse it at the service, so the button is not offered there.
 */
export function flattenOn(market: Pick<DeskMarket, 'open' | 'state'>): boolean {
  return market.open && (market.state === null || market.state === 'OPEN' || market.state === 'LIMIT_ONLY');
}
/** Restricted modes in which no new order is taken at all. */
const NO_NEW_ORDERS: ReadonlySet<string> = new Set(['CANCEL_ONLY', 'REDUCE_ONLY', 'HALTED']);

/**
 * What the ticker says about trading here. 'open' only when the form is on and the state is OPEN (or unnamed), so the
 * strip never reads Open while the form refuses. Any other named state (LIMIT_ONLY, CANCEL_ONLY, HALTED ...) is named,
 * with `newOrders` true only where the desk still takes some new orders (limit-only, post-only); any other state is
 * 'closed' (never shown raw); a listing with no state is 'unlisted'.
 */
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

/** Real spot markets only (no paper markets). */
export function toDeskMarkets(listings: readonly DeskListing[]): DeskMarket[] {
  return listings.filter((m) => m.spot && !m.paper).map(toDeskMarket);
}

/** "BTC/USDT" -> "BTC-USDT": the shape the desk route uses. */
export const pairOf = (symbol: string): string => symbol.replace('/', '-');

/**
 * The venue market `symbol` names: the one listed exactly so, else the only one that reads the same in any case; none when
 * nothing does, or when two do and the case can't tell them apart. An address writes a market in capitals (`/trade/futures/`
 * and `/trade/spot/` route through `normalizePair`), while the venue keeps its own case (`xyz:TSLA-PERP`, `kPEPE-PERP`), so
 * an exact match alone sends those markets' desks to another one (#13503).
 */
export function venueMarketNamed<M extends { symbol: string }>(markets: readonly M[], symbol: string | null): M | undefined {
  if (symbol === null) return undefined;
  const exact = markets.find((m) => m.symbol === symbol);
  if (exact) return exact;
  const wanted = symbol.toUpperCase();
  const alike = markets.filter((m) => m.symbol.toUpperCase() === wanted);
  return alike.length === 1 ? alike[0] : undefined;
}

/** The market a route pair names (`BTC-USDT`, any case or separator the router already normalised). */
export function findMarket(markets: readonly DeskMarket[], pair: string): DeskMarket | undefined {
  const wanted = pair.toUpperCase();
  return markets.find((m) => pairOf(m.symbol).toUpperCase() === wanted || m.symbol.toUpperCase() === wanted);
}
