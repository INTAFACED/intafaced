/**
 * The user-venue door's wiring (src/venue/): the doors, their router, our listings of the venue's markets and the
 * internal deposits read. index.ts calls `wireUserVenue` once and `startAtBoot` where the door used to connect, so a
 * journey that adds to the door edits this file, not the service's wiring file.
 */
import { createPaidSignatureGate } from './paid-signatures.js';
import { createCashLegClient } from '../convert/cash-leg-client.js';
import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import type { EventBus } from '@intafaced/events';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import type { ServiceAuthMode, ServiceSigner, ServiceVerifier, StepUpCheck } from '@intafaced/contracts';
import { env } from '../env.js';
import { createMarketMaintenanceReader } from '../market-maintenance-read.js';
import type { RankPerksSource } from '../spot/rank-perks.js';
import { builderFeesAt } from './builder-fee-versions.js';
import { createFeeSaverClient } from './fee-saver-client.js';
import { HttpUserVenue } from './http-user-venue.js';
import { VenueReadCallers } from './venue-read-callers.js';
import { registerInternalVenueDeposits } from './internal-deposits.js';
import { registerInternalEquity } from './internal-equity.js';
import { registerInternalOurFills } from './internal-our-fills.js';
import { registerInternalRealised } from './internal-realised.js';
import { SqlPreparedActionStore } from './prepared-action-store.js';
import { DailyLossGuard } from './daily-loss-limit.js';
import { createIdentityTradingRestrictionRead } from './trading-restriction.js';
import { createEmailProofClient } from '../spot/email-proof.js';
import { SqlDailyLossLimitStore } from './daily-loss-limit-store.js';
import { UserVenueDoor, parseBuilderAddress, parseBuilderFee, parseInstantOrderMaxQuote, parseOrdersPageMax } from './user-venue-door.js';
import { SqlVenueListingStore } from './venue-listing-store.js';
import {
  StoreVenueRoutingGate,
  assertTestListingsAllowed,
  busVenueDelistingNotices,
  parseTestListings,
  publishPendingDelistingNotices,
  TestListingSeed,
} from './venue-listing.js';
import { UserVenueRouter, parseUserVenueUrls } from './venue-router.js';
import { parseVenueEligibilityLevel } from './venue-eligibility.js';
import { signerRecoveryThreads } from './signer-recovery.js';
import { SqlVenueSellQuoteStore, VenueSellQuotes } from './venue-sell-quotes.js';
import { SqlConvertQuoteStore, VenueConverts } from './venue-convert.js';

const SIGNER_RECOVERY_THREADS = 2;
export function wireUserVenue(deps: {
  app: FastifyInstance;
  sql: Sql;
  bus: Pick<EventBus, 'publish'>;
  stepUp: StepUpCheck;
  perks: RankPerksSource;
  outS2s?: { signer: ServiceSigner; mode: ServiceAuthMode };
  doorS2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
}) {
  const { app, sql, bus, stepUp, perks, outS2s, doorS2s } = deps;
  // The B1 user-venue door (src/venue/): off unless TRADE_USER_VENUE_URL is set. A TEST venue is refused unless the RAW
  // APP_ENV is exactly dev or test; checked here at boot when the venue answers, and again whenever the door reconnects.
  const userVenueUrl = env.TRADE_USER_VENUE_URL.trim();
  // Our listings of the venue's markets (J-cex-spot-16). The LOCAL TEST seed lists the stack's TEST markets on a TEST venue
  // only, and is refused at boot outside APP_ENV dev or test.
  const venueListings = new SqlVenueListingStore(sql);
  const venueDelistingNotices = busVenueDelistingNotices(bus);
  const testListings = parseTestListings(env.TRADE_USER_VENUE_TEST_LISTINGS);
  assertTestListingsAllowed(testListings, process.env.APP_ENV);
  // Seeded once per process after the door first connects, never inside connect: a seed failure is logged and retried by
  // the sweep below, and the door (cancels included) keeps working.
  // J-derivatives-28: the primary venue, then each venue of TRADE_USER_VENUE_URLS (comma-separated), one door each, all
  // behind one router. Every door shares the store, the builder fee and the listing gate; each seeds its own TEST listings.
  const eligibilityLevel = parseVenueEligibilityLevel(env.TRADE_USER_VENUE_ELIGIBILITY_LEVEL);
  const userVenueUrls = userVenueUrl ? [userVenueUrl, ...parseUserVenueUrls(env.TRADE_USER_VENUE_URLS)] : [];
  const userVenueStore = new SqlPreparedActionStore(sql);
  const testListingSeeds = userVenueUrls.map(
    () =>
      new TestListingSeed({
        store: venueListings,
        symbols: testListings,
        appEnv: process.env.APP_ENV,
        now: () => new Date(),
        log: (err) =>
          process.stderr.write(
            `${JSON.stringify({ level: 'warn', msg: 'trade.venue_listings.test_seed_failed', message: err instanceof Error ? err.message : String(err) })}\n`,
          ),
      }),
  );
  const feeSaverCoupons = env.CAMPAIGNS_URL.trim()
    ? createFeeSaverClient(env.CAMPAIGNS_URL.trim(), env.INTERNAL_SERVICE_SECRET, outS2s)
    : null;
  const maintenanceBoard = createMarketMaintenanceReader({ notifyUrl: env.NOTIFY_URL });
  // The person's own daily loss limit (daily-loss-limit.ts): one store, checked by every door on a fresh opening order.
  const dailyLossStore = new SqlDailyLossLimitStore(sql);
  const dailyLoss = new DailyLossGuard({ store: dailyLossStore, now: () => new Date() });
  // Who in svc-trade reads the venue, a minute at a time: the venue's own counter says what left, not who asked.
  const readCallers = new VenueReadCallers(
    () => new Date(),
    (minute) => process.stderr.write(`${JSON.stringify({ level: 'info', msg: 'trade.venue_reads_minute', ...minute })}\n`),
  );
  // Identity's trading restriction (J-support-public-20 #7): every door reads it per new order, and refuses when unreadable.
  const tradingRestriction = createIdentityTradingRestrictionRead({
    baseUrl: env.IDENTITY_URL,
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: outS2s,
  });
  // Identity's email proof (J-identity-01 #8): every door reads it per new order, and refuses when unreadable.
  const emailProof = createEmailProofClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
  const signerRecovery = userVenueUrls.length > 0 ? signerRecoveryThreads(SIGNER_RECOVERY_THREADS) : null;
  const userVenueDoors = userVenueUrls.map(
    (url, i) =>
      new UserVenueDoor({
        connect: async () => {
          const venue = await HttpUserVenue.connect({
            baseUrl: url,
            timeoutMs: env.TRADE_USER_VENUE_TIMEOUT_MS,
            onRead: readCallers.onRead,
          });
          testListingSeeds[i]!.connected(venue);
          return venue;
        },
        listings: new StoreVenueRoutingGate(venueListings),
        maintenanceBoard,
        dailyLoss,
        tradingRestriction,
        emailProof,
        ...(env.PROTOCOL_URL ? { paidSignatures: createPaidSignatureGate(env.PROTOCOL_URL) } : {}),
        appEnv: process.env.APP_ENV,
        betaPosture: process.env.INTAFACED_BETA_POSTURE,
        store: userVenueStore,
        stepUp,
        builder: parseBuilderFee(env.TRADE_USER_VENUE_BUILDER_ADDRESS, env.TRADE_USER_VENUE_BUILDER_FEE_BPS),
        builderAddress: parseBuilderAddress(env.TRADE_USER_VENUE_BUILDER_ADDRESS),
        slippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
        spreadLimitBps: env.TRADE_MARKET_SPREAD_LIMIT_BPS,
        closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
        instantOrderMaxQuote: parseInstantOrderMaxQuote(env.TRADE_INSTANT_ORDER_MAX_QUOTE),
        ordersPageMax: parseOrdersPageMax(env.TRADE_USER_VENUE_ORDERS_PAGE_MAX),
        // J-cex-spot-07: the owner's published dead-man timeouts arm the venue's own scheduled cancel.
        scheduledCancelTimeouts: env.TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC,
        // J-derivatives-12 #5: the owner's eligibility level for the venue's perpetuals; blank refuses every new position.
        eligibility: { level: eligibilityLevel },
        // J-cex-spot-17: the builder-fee version in force when an order is prepared, by venue and market group.
        builderFeesAt: async (at) => (await builderFeesAt(sql, at)).book,
        now: () => new Date(),
        ...(signerRecovery ? { recoverSigner: signerRecovery.recover } : {}),
        // J-campaigns-09 #2 #3: the rank's discount and a fee-saver coupon on our builder fee; either unreadable is skipped.
        feeDiscounts: {
          rankBps: async (userId) => {
            try {
              return (await perks.perksOf(userId)).feeDiscountBps;
            } catch {
              return null;
            }
          },
          coupons: feeSaverCoupons,
          skipped: (what, userId, orderKey) =>
            process.stderr.write(
              `${JSON.stringify({ level: 'warn', msg: 'trade.builder_fee_discount_skipped', what, userId, orderKey })}\n`,
            ),
        },
      }),
  );
  const userVenue = userVenueDoors[0] ?? null;
  const userVenueRouter =
    userVenueDoors.length > 0 ? new UserVenueRouter({ doors: userVenueDoors, store: userVenueStore, now: () => new Date() }) : null;
  // The primary venue's deposits for one wallet, read by svc-campaigns' welcome checklist (J-campaigns-04 #2 #3).
  registerInternalVenueDeposits(app, { door: userVenue, secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
  // The primary venue's fills of one person's orders placed through our door, read by svc-campaigns' competitions
  // (J-campaigns-11 #3 #4).
  registerInternalOurFills(app, {
    fills: { venue: userVenue ? () => userVenue.venue() : null, store: userVenueStore, now: () => new Date() },
    secret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
  });
  // The primary venue's equity of one person in one asset, read by svc-campaigns' airdrop snapshots and reward pools'
  // minimum balance (J-campaigns-13 #2 #4).
  registerInternalEquity(app, {
    equity: { venue: userVenue ? () => userVenue.venue() : null, store: userVenueStore, now: () => new Date() },
    secret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
  });
  // The primary venue's realised result of one person in one asset over a window, read by svc-bank's pay yourself
  // (J-bank-31 #2 #7).
  registerInternalRealised(app, {
    realised: { venue: userVenue ? () => userVenue.venue() : null, store: userVenueStore, now: () => new Date() },
    secret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
  });
  // Convert's sell quotes priced by the venue on the customer's own venue account (J-cex-spot-17 #8), on the primary
  // venue's door. Off with the door.
  const venueSellQuotes = userVenue
    ? new VenueSellQuotes({ door: userVenue, store: new SqlVenueSellQuoteStore(sql), now: () => new Date() })
    : null;
  // Convert on the customer's own venue account (J-cex-spot-11): quotes hold nothing; an accept is one venue order the
  // wallet signs. On whichever door the request names. Off with the door.
  const venueConverts = userVenueRouter
    ? new VenueConverts({
        store: new SqlConvertQuoteStore(sql),
        now: () => new Date(),
        enabled: env.TRADE_CONVERT_ENABLED,
        windowMs: env.TRADE_CONVERT_ACCEPT_WINDOW_MS,
        slippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
        // The partner's cash leg of a cash convert (#11), asked as the person through svc-bank; blank BANK_URL offers none.
        cashLeg: createCashLegClient(env.BANK_URL),
      })
    : null;

  /** The listing sweep, then each door's first connect; index.ts awaits it where the door has always connected. */
  async function startAtBoot(): Promise<void> {
    // A delisting notice the bus did not take when it was written is sent again (the consumer files it once).
    setInterval(() => {
      for (const seed of testListingSeeds) void seed.retry();
      publishPendingDelistingNotices(venueListings, venueDelistingNotices, () => new Date()).catch((err: unknown) =>
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.venue_delisting.notice_sweep_failed', message: String(err) })}\n`,
        ),
      );
    }, 60_000).unref();
    for (const door of userVenueDoors) {
      try {
        await door.venue();
      } catch (err) {
        if (err instanceof VenueRefusalError && err.refusal.code === 'test_venue_outside_test') throw err;
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.user_venue.unreachable_at_boot', message: err instanceof Error ? err.message : String(err) })}\n`,
        );
      }
    }
  }

  return {
    userVenueDoors,
    userVenue,
    userVenueRouter,
    userVenueStore,
    venueListings,
    venueDelistingNotices,
    venueSellQuotes,
    venueConverts,
    dailyLossStore,
    startAtBoot,
  };
}
