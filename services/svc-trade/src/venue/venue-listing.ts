import { logLine } from '@intafaced/feature-kit';
import { compare, formatAmount, mul, type Amount } from '@intafaced/ledger-client/money';
import type { EventBus } from '@intafaced/events';
import type { UpcomingMaintenance } from '@intafaced/contracts/market-maintenance';
import { isTestVenue, venueSymbolBody, type PlaceUserOrderIntent, type UserVenue, type UserVenueMarket } from '@intafaced/venue-contracts';
import type { VenueLimitVersion, VenueListingStore, VenueListingVersion, VenueRoutingState } from './venue-listing-store.js';

export type VenueRouteRefusalCode =
  | 'trade.venue_market_not_listed'
  | 'trade.venue_routing_stopped'
  | 'trade.venue_market_not_open'
  | 'trade.venue_market_delisted'
  | 'trade.venue_routing_close_only'
  | 'trade.venue_order_above_limit';

export class VenueRouteRefusal extends Error {
  constructor(
    readonly code: VenueRouteRefusalCode,
    message: string,
  ) {
    super(message);
    this.name = 'VenueRouteRefusal';
  }
}

export interface ShownListing {
  readonly version: number;
  readonly opensAt: Date;
  readonly delistsAt: Date | null;
  readonly routing: VenueRoutingState;
  readonly open: boolean;
  readonly delisted: boolean;
  readonly maxOrderQty: Amount | null;
  readonly maxOrderNotional: Amount | null;
}

export type ListedVenueMarket = UserVenueMarket & {
  readonly listing: ShownListing;
  readonly upcomingMaintenance?: UpcomingMaintenance;
};

export interface VenueRoutingGate {
  shown(venueId: string, at: Date): Promise<ReadonlyMap<string, ShownListing>>;
  admitPlace(venueId: string, intent: PlaceUserOrderIntent, at: Date): Promise<void>;
}

function shownOf(listing: VenueListingVersion, limits: VenueLimitVersion | null, at: Date): ShownListing {
  return {
    version: listing.version,
    opensAt: listing.opensAt,
    delistsAt: listing.delistsAt,
    routing: listing.routing,
    open: listing.opensAt.getTime() <= at.getTime(),
    delisted: listing.delistsAt !== null && listing.delistsAt.getTime() <= at.getTime(),
    maxOrderQty: limits?.maxOrderQty ?? null,
    maxOrderNotional: limits?.maxOrderNotional ?? null,
  };
}

/** What was shown last on a venue: the very same as long as the store hands out the same rows and no market opens or is delisted. */
interface LastShown {
  readonly listings: readonly VenueListingVersion[];
  readonly limits: readonly VenueLimitVersion[];
  readonly fromMs: number;
  /** The first moment after `fromMs` at which a market opens or is delisted. */
  readonly untilMs: number;
  readonly shown: ReadonlyMap<string, ShownListing>;
}

export class StoreVenueRoutingGate implements VenueRoutingGate {
  private readonly lastShown = new Map<string, LastShown>();

  constructor(private readonly store: VenueListingStore) {}

  async shown(venueId: string, at: Date): Promise<ReadonlyMap<string, ShownListing>> {
    const [listings, latestLimits] = await Promise.all([this.store.latestListings(venueId), this.store.latestLimitsBySymbol(venueId)]);
    const fromMs = at.getTime();
    const last = this.lastShown.get(venueId);
    if (last && last.listings === listings && last.limits === latestLimits && fromMs >= last.fromMs && fromMs < last.untilMs)
      return last.shown;
    const limits = new Map<string, VenueLimitVersion>(latestLimits.map((row) => [row.symbol, row]));
    const out = new Map<string, ShownListing>();
    let untilMs = Infinity;
    for (const listing of listings) {
      out.set(listing.symbol, shownOf(listing, limits.get(listing.symbol) ?? null, at));
      const opensMs = listing.opensAt.getTime();
      const delistsMs = listing.delistsAt?.getTime() ?? Infinity;
      if (opensMs > fromMs && opensMs < untilMs) untilMs = opensMs;
      if (delistsMs > fromMs && delistsMs < untilMs) untilMs = delistsMs;
    }
    this.lastShown.set(venueId, { listings, limits: latestLimits, fromMs, untilMs, shown: out });
    return out;
  }

  async admitPlace(venueId: string, intent: PlaceUserOrderIntent, at: Date): Promise<void> {
    const [listing, limits] = await Promise.all([
      this.store.latestListing(venueId, intent.symbol),
      this.store.latestLimits(venueId, intent.symbol),
    ]);
    if (!listing) {
      throw new VenueRouteRefusal('trade.venue_market_not_listed', `${intent.symbol} is not a market INTAFACED shows on this venue`);
    }
    const shown = shownOf(listing, limits, at);
    if (shown.routing === 'stop') {
      throw new VenueRouteRefusal('trade.venue_routing_stopped', `INTAFACED stopped routing new orders to ${intent.symbol}`);
    }
    if (!shown.open) {
      throw new VenueRouteRefusal(
        'trade.venue_market_not_open',
        `${intent.symbol} opens on INTAFACED at ${listing.opensAt.toISOString()}; no order is routed before then`,
      );
    }
    if (shown.delisted && !intent.reduceOnly) {
      throw new VenueRouteRefusal(
        'trade.venue_market_delisted',
        `${intent.symbol} was delisted on INTAFACED at ${listing.delistsAt!.toISOString()}; only closing (reduce-only) orders are routed`,
      );
    }
    if (shown.routing === 'close_only' && !intent.reduceOnly) {
      throw new VenueRouteRefusal(
        'trade.venue_routing_close_only',
        `INTAFACED routes only closing (reduce-only) orders to ${intent.symbol}`,
      );
    }
    if (shown.maxOrderQty !== null && compare(intent.amount, shown.maxOrderQty) > 0) {
      throw new VenueRouteRefusal(
        'trade.venue_order_above_limit',
        `the order size is above INTAFACED's largest routed order on ${intent.symbol} (${formatAmount(shown.maxOrderQty)})`,
      );
    }
    if (shown.maxOrderNotional !== null && compare(mul(intent.amount, intent.price, 'ceil'), shown.maxOrderNotional) > 0) {
      throw new VenueRouteRefusal(
        'trade.venue_order_above_limit',
        `the order notional is above INTAFACED's largest routed order on ${intent.symbol} (${formatAmount(shown.maxOrderNotional)})`,
      );
    }
  }
}

export const LOCAL_TEST_SEED_OPERATOR = 'LOCAL TEST stack seed' as const;
export const LOCAL_TEST_SEED_APPROVER = 'LOCAL TEST stack seed approval' as const;

/** In the seed's list: every market the venue itself offers, so its new ones come in by themselves. */
const EVERY_MARKET = '*';
/** A venue symbol, without its dex prefix. External: Hyperliquid prices some coins by the thousand and names them with a small k (`kPEPE`). */
export const VENUE_SYMBOL_BODY = /^k?[A-Z0-9][A-Z0-9/._-]{0,63}$/;

export function parseTestListings(raw: string | undefined): readonly string[] {
  const text = (raw ?? '').trim();
  if (text === '') return [];
  const symbols = text.split(',').map((s) => s.trim());
  for (const s of symbols) {
    if (s !== EVERY_MARKET && !VENUE_SYMBOL_BODY.test(venueSymbolBody(s))) {
      throw new Error(`TRADE_USER_VENUE_TEST_LISTINGS must be a comma list of venue symbols, got ${JSON.stringify(raw)}`);
    }
  }
  return [...new Set(symbols)];
}

export function assertTestListingsAllowed(symbols: readonly string[], appEnv: string | undefined): void {
  if (symbols.length === 0) return;
  if (appEnv !== 'dev' && appEnv !== 'test') {
    throw new Error(
      `TRADE_USER_VENUE_TEST_LISTINGS is a LOCAL TEST seed and is refused outside APP_ENV dev or test (got ${JSON.stringify(appEnv ?? null)})`,
    );
  }
}

export async function seedTestListings(
  store: VenueListingStore,
  venue: UserVenue,
  symbols: readonly string[],
  appEnv: string | undefined,
  now: Date,
): Promise<readonly string[]> {
  if (symbols.length === 0) return [];
  assertTestListingsAllowed(symbols, appEnv);
  if (!isTestVenue(venue.venue)) throw new Error(`the LOCAL TEST listing seed is refused on ${venue.venue.id}: it is not a TEST venue`);
  const markets = (await venue.markets(null)).value;
  const listed = new Set(markets.map((m) => m.symbol));
  const takesEvery = symbols.includes(EVERY_MARKET);
  const every = takesEvery ? markets.filter((m) => m.status !== 'delisted').map((m) => m.symbol) : [];
  if (takesEvery && every.length === 0) throw new Error(`${venue.venue.id} has not read its markets yet`);
  const written: string[] = [];
  for (const symbol of new Set([...symbols, ...every])) {
    if (!listed.has(symbol)) continue;
    const latest = await store.latestListing(venue.venue.id, symbol);
    const ownDelisting = latest !== null && latest.change === 'delisting' && latest.proposerId === LOCAL_TEST_SEED_OPERATOR;
    if (latest && !ownDelisting) continue;
    const version = (latest?.version ?? 0) + 1;
    const outcome = await store.appendListing({
      venueId: venue.venue.id,
      symbol,
      version,
      change: 'listing',
      opensAt: now,
      delistsAt: null,
      routing: 'show',
      approvalId: `test-stack-listing:${venue.venue.id}:${symbol}${version === 1 ? '' : `:${version}`}`,
      proposerId: LOCAL_TEST_SEED_OPERATOR,
      approverId: LOCAL_TEST_SEED_APPROVER,
      executorId: LOCAL_TEST_SEED_OPERATOR,
      reason: 'LOCAL TEST seed: listed for the TEST stack',
      recordedAt: now,
    });
    if (outcome === 'written') written.push(symbol);
  }
  // A venue that has not read all of its markets yet must not take the others off the list, so there the venue itself ends one.
  const ended = new Set(markets.filter((m) => m.status === 'delisted').map((m) => m.symbol));
  const stays = (symbol: string) => (takesEvery ? !ended.has(symbol) : symbols.includes(symbol));
  for (const latest of await store.latestListings(venue.venue.id)) {
    if (stays(latest.symbol) || latest.proposerId !== LOCAL_TEST_SEED_OPERATOR || latest.delistsAt !== null) continue;
    const version = latest.version + 1;
    await store.appendListing({
      venueId: venue.venue.id,
      symbol: latest.symbol,
      version,
      change: 'delisting',
      opensAt: latest.opensAt,
      delistsAt: now,
      routing: latest.routing,
      approvalId: `test-stack-delisting:${venue.venue.id}:${latest.symbol}:${version}`,
      proposerId: LOCAL_TEST_SEED_OPERATOR,
      approverId: LOCAL_TEST_SEED_APPROVER,
      executorId: LOCAL_TEST_SEED_OPERATOR,
      reason: 'LOCAL TEST seed: no longer in the TEST stack seed',
      recordedAt: now,
    });
  }
  return written;
}

/** The first waits after a try that failed: 250 ms, then twice as long each time. After the last of them the sweep of every minute goes on. */
const SEED_AGAIN_MS = 250;
const SEED_AGAIN_UP_TO_MS = 16_000;

export class TestListingSeed {
  private done = false;
  private running: Promise<void> | null = null;
  private venue: UserVenue | null = null;

  constructor(
    private readonly deps: {
      readonly store: VenueListingStore;
      readonly symbols: readonly string[];
      readonly appEnv: string | undefined;
      readonly now: () => Date;
      readonly log: (err: unknown) => void;
    },
  ) {}

  connected(venue: UserVenue): void {
    this.venue = venue;
    void this.untilListed();
  }

  /** A venue answers up to a second before it has read its own markets. Until they are listed here the app shows none, so this doesn't wait for the sweep. */
  private async untilListed(): Promise<void> {
    await this.retry();
    for (let wait = SEED_AGAIN_MS; !this.done && this.deps.symbols.length > 0 && wait <= SEED_AGAIN_UP_TO_MS; wait *= 2) {
      await new Promise<void>((resolve) => setTimeout(resolve, wait).unref());
      await this.retry();
    }
  }

  retry(): Promise<void> {
    if (this.done || this.deps.symbols.length === 0 || !this.venue) return Promise.resolve();
    if (!this.running) {
      const venue = this.venue;
      this.running = (async () => {
        try {
          await seedTestListings(this.deps.store, venue, this.deps.symbols, this.deps.appEnv, this.deps.now());
          this.done = true;
        } catch (err) {
          this.deps.log(err);
        } finally {
          this.running = null;
        }
      })();
    }
    return this.running;
  }
}

export interface VenueDelistingNotices {
  publish(notice: { noticeKey: string; venueId: string; symbol: string; delistsAt: Date; scheduledAt: Date }): Promise<void>;
}

export function busVenueDelistingNotices(bus: Pick<EventBus, 'publish'>): VenueDelistingNotices {
  return {
    async publish(n) {
      await bus.publish(
        'venueDelistingScheduled',
        {
          venueId: n.venueId,
          symbol: n.symbol,
          delistsAt: n.delistsAt.toISOString(),
          scheduledAt: n.scheduledAt.toISOString(),
          noticeKey: n.noticeKey,
        },
        { idempotencyKey: n.noticeKey },
      );
    },
  };
}

export const NO_VENUE_DELISTING_NOTICES: VenueDelistingNotices = {
  async publish() {
    throw new Error('no event bus is wired for venue delisting notices');
  },
};

type Warn = (message: string, fields: Record<string, string>) => void;
const defaultWarn: Warn = (message, fields) => process.stderr.write(logLine({ level: 'warn', msg: message, ...fields }));

export async function publishPendingDelistingNotices(
  store: VenueListingStore,
  notices: VenueDelistingNotices,
  now: () => Date,
  warn: Warn = defaultWarn,
): Promise<number> {
  let sent = 0;
  for (const n of await store.pendingNotices(100)) {
    try {
      await notices.publish(n);
    } catch (err) {
      warn('trade.venue_delisting.notice_unsent', { noticeKey: n.noticeKey, error: String(err) });
      continue;
    }
    await store.markNoticePublished(n.noticeKey, now());
    sent += 1;
  }
  return sent;
}
