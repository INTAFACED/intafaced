import { setImmediate as nextTurn } from 'node:timers/promises';
import { betaShortcuts, isExplicitDevOrTest } from '@intafaced/config';
import { createPaidSignatureGate } from './paid-signatures.js';
import { OwnWallets } from './own-wallets.js';
import { createUnconfiguredWalletConnectionGate, createVenueWalletConnectionGate } from './wallet-connection.js';
import { createCashLegClient } from '../convert/cash-leg-client.js';
import type { FastifyInstance } from 'fastify';
import type { Sql } from 'postgres';
import { z } from 'zod';
import type { EventBus } from '@intafaced/events';
import { VenueRefusalError } from '@intafaced/venue-contracts';
import type { ServiceAuthMode, ServiceSigner, ServiceVerifier, StepUpCheck } from '@intafaced/contracts';
import { env } from '../env.js';
import { createMarketMaintenanceReader } from '../market-maintenance-read.js';
import type { RankPerksSource } from '../spot/rank-perks.js';
import { builderFeesAt } from './builder-fee-versions.js';
import { HttpUserVenue } from './http-user-venue.js';
import { VenueReadCallers } from './venue-read-callers.js';
import { registerClosingApproval } from './closing-approval-door.js';
import { registerInternalRealised } from './internal-realised.js';
import { SqlNewOrdersStop } from './new-orders-stop.js';
import type { OrderSender } from './who-sends.js';
import { SqlPreparedActionStore } from './prepared-action-store.js';
import { DailyLossGuard } from './daily-loss-limit.js';
import { PersonDayCounter } from './person-day.js';
import { createIdentityTradingRestrictionRead } from './trading-restriction.js';
import { createIdentityLiveSignInsRead } from '@intafaced/contracts/identity-live-sign-ins-client';
import { createIdentityKycGatesRead } from './kyc-gates.js';
import { SqlDailyLossLimitStore } from './daily-loss-limit-store.js';
import { CoolDownGuard } from './cool-down.js';
import { SqlCoolDownStore } from './cool-down-store.js';
import { TradeLimitGuard } from './trade-limit.js';
import { SqlTradeLimitStore } from './trade-limit-store.js';
import {
  UserVenueDoor,
  UserVenueDoorError,
  parseBuilderAddress,
  parseReferralCode,
  parseBuilderFee,
  parseInstantOrderMaxQuote,
  parseOrdersPageMax,
} from './user-venue-door.js';
import { isPublicTestAgentKeySeed, publicTestAgentApprovalKind } from './agent-key.js';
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
import { ActionGuards } from './action-guard.js';
import { SqlPositionOpenings } from './position-openings.js';
import { parseVenueEligibilityLevel } from './venue-eligibility.js';
import { signerRecoveryThreads } from './signer-recovery.js';
import { SqlConvertQuoteStore, VenueConverts } from './venue-convert.js';
import { readVenueLeft } from '../closure/venue-left.js';
import { wirePartnerDesk } from '../partner-desk/wire.js';
import { NO_DAY_LINES, parseDayLinesPace, SqlDayLineStore, VenueDayLines, type DayLinesReader } from './venue-day-lines.js';

const SIGNER_RECOVERY_THREADS = 2;
/**
 * External: The Hyperliquid connector gives a signed action 10 s before it calls the outcome unknown, and the app gives a request 15 s.
 * Between the two, so the connector's own answer is heard.
 */
const VENUE_SUBMIT_TIMEOUT_MS = 12_000;
const DAY_LINES_AT_ONCE = 2;
export function wireUserVenue(deps: {
  stopSpreads?: import('./user-venue-door.js').UserVenueDoorDeps['stopSpreads'];
  cameBack?: import('./user-venue-door.js').UserVenueDoorDeps['cameBack'];
  app: FastifyInstance;
  sql: Sql;
  /** Null: what it sends carries no name, and an order whose process died is free only when its time is over. */
  sender: Pick<OrderSender, 'id' | 'name'> | null;
  bus: Pick<EventBus, 'publish'>;
  stepUp: StepUpCheck;
  perks: RankPerksSource;
  outS2s?: { signer: ServiceSigner; mode: ServiceAuthMode };
  doorS2s?: { verifier: ServiceVerifier; mode: ServiceAuthMode };
}) {
  const { app, sql, bus, stepUp, perks, outS2s, doorS2s } = deps;
  const userVenueUrl = env.TRADE_USER_VENUE_URL.trim();
  const venueListings = new SqlVenueListingStore(sql);
  const venueDelistingNotices = busVenueDelistingNotices(bus);
  const testListings = parseTestListings(env.TRADE_USER_VENUE_TEST_LISTINGS);
  assertTestListingsAllowed(testListings, process.env.APP_ENV);
  const eligibilityLevel = parseVenueEligibilityLevel(env.TRADE_USER_VENUE_ELIGIBILITY_LEVEL);
  const userVenueUrls = userVenueUrl ? [userVenueUrl, ...parseUserVenueUrls(env.TRADE_USER_VENUE_URLS)] : [];
  if (
    userVenueUrls.length > 0 &&
    isPublicTestAgentKeySeed(env.TRADE_AGENT_KEY_SEED) &&
    process.env.APP_ENV !== 'dev' &&
    process.env.APP_ENV !== 'test'
  ) {
    throw new UserVenueDoorError(
      `the public TEST TRADE_AGENT_KEY_SEED is refused outside APP_ENV dev or test (APP_ENV: ${process.env.APP_ENV ?? 'unset'}); mint a per-host secret seed`,
      'trade.public_agent_key_seed',
      500,
    );
  }
  const userVenueStore = new SqlPreparedActionStore(sql, deps.sender);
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
  const maintenanceBoard = createMarketMaintenanceReader({ notifyUrl: env.NOTIFY_URL });
  const dailyLossStore = new SqlDailyLossLimitStore(sql);
  /** Where strategies trade beside a person, a daily limit is for everything of theirs together. Undefined: each account counts its own day. */
  const personDays = env.TRADE_STRATEGY_RUNS === 'on' ? new PersonDayCounter() : undefined;
  const dailyLoss = new DailyLossGuard({ store: dailyLossStore, now: () => new Date(), days: personDays });
  const coolDownStore = new SqlCoolDownStore(sql);
  const coolDown = new CoolDownGuard({ store: coolDownStore, now: () => new Date() });
  const tradeLimitStore = new SqlTradeLimitStore(sql);
  const tradeLimit = new TradeLimitGuard({ store: tradeLimitStore, now: () => new Date() });
  const readCallers = new VenueReadCallers(
    () => new Date(),
    (minute) => process.stderr.write(`${JSON.stringify({ level: 'info', msg: 'trade.venue_reads_minute', ...minute })}\n`),
    { captureStacks: process.env.TRADE_VENUE_READ_CALLER_STACKS === '1' },
  );
  const tradingRestriction = createIdentityTradingRestrictionRead({
    baseUrl: env.IDENTITY_URL,
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: outS2s,
  });
  const liveSignIns = createIdentityLiveSignInsRead({
    service: 'svc-trade',
    baseUrl: env.IDENTITY_URL,
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: outS2s,
  });
  const kycGates = createIdentityKycGatesRead({
    baseUrl: env.IDENTITY_URL,
    internalSecret: env.INTERNAL_SERVICE_SECRET,
    s2s: outS2s,
  });
  const partnerDesk = wirePartnerDesk({
    url: env.TRADE_PARTNER_DESK_URL,
    sql,
    ...(env.TRADE_PARTNER_DESK_SECRET
      ? { internalSecret: env.TRADE_PARTNER_DESK_SECRET, s2s: undefined }
      : { internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: outS2s }),
  });
  const protocolUrl = env.PROTOCOL_URL.trim();
  const walletConnection = protocolUrl
    ? createVenueWalletConnectionGate(protocolUrl, env.INTERNAL_SERVICE_SECRET, { s2s: outS2s })
    : isExplicitDevOrTest(process.env.APP_ENV)
      ? undefined
      : createUnconfiguredWalletConnectionGate();
  const pqAccountUrl = env.PROTOCOL_PQ_ACCOUNT_URL.trim() || protocolUrl;
  const pqAccounts = pqAccountUrl ? createVenueWalletConnectionGate(pqAccountUrl, env.INTERNAL_SERVICE_SECRET, { s2s: outS2s }) : undefined;
  const signerRecovery =
    userVenueUrls.length > 0
      ? signerRecoveryThreads(SIGNER_RECOVERY_THREADS, {
          warm: process.env.APP_ENV === 'prod' || process.env.APP_ENV === 'staging',
          late: (afterMs) =>
            process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.signer_recovery.thread_late', afterMs })}\n`),
        })
      : null;
  const userVenueDoors = userVenueUrls.map(
    (url, i) =>
      new UserVenueDoor({
        stopSpreads: deps.stopSpreads,
        cameBack: deps.cameBack,
        connect: async () => {
          const venue = await HttpUserVenue.connect({
            baseUrl: url,
            timeoutMs: env.TRADE_USER_VENUE_TIMEOUT_MS,
            submitTimeoutMs: Math.max(env.TRADE_USER_VENUE_TIMEOUT_MS, VENUE_SUBMIT_TIMEOUT_MS),
            onRead: readCallers.onRead,
          });
          testListingSeeds[i]!.connected(venue);
          return venue;
        },
        listings: new StoreVenueRoutingGate(venueListings),
        sinceClose: (venueId, symbol, closedAt) => dayLines.sinceClose(venueId, symbol, closedAt),
        maintenanceBoard,
        dailyLoss,
        coolDown,
        tradeLimit,
        tradingRestriction,
        newOrders: new SqlNewOrdersStop(sql),
        ...(partnerDesk ? { leaderParts: partnerDesk.leaderParts } : {}),
        liveSignIns,
        rememberSeconds: betaShortcuts().rememberSeconds,
        kycGates,
        ...(protocolUrl ? { paidSignatures: createPaidSignatureGate(protocolUrl, env.INTERNAL_SERVICE_SECRET, { s2s: outS2s }) } : {}),
        ...(walletConnection ? { walletConnection } : {}),
        ...(pqAccounts ? { pqAccounts } : {}),
        guards: new ActionGuards({ seed: env.TRADE_AGENT_KEY_SEED, openings: new SqlPositionOpenings(sql) }),
        strategyRuns: env.TRADE_STRATEGY_RUNS === 'on',
        cameBackAt: env.TRADE_CAME_BACK_AT ?? null,
        appEnv: process.env.APP_ENV,
        betaPosture: process.env.INTAFACED_BETA_POSTURE,
        agentKeySeed: env.TRADE_AGENT_KEY_SEED,
        closeWhileFrozen: env.TRADE_CLOSE_WHILE_FROZEN === 'on',
        store: userVenueStore,
        stepUp,
        builder: parseBuilderFee(env.TRADE_USER_VENUE_BUILDER_ADDRESS, env.TRADE_USER_VENUE_BUILDER_FEE_BPS, {
          sale: env.TRADE_USER_VENUE_SALE_FEE_BPS,
          waiting: env.TRADE_USER_VENUE_WAITING_FEE_BPS,
        }),
        builderAddress: parseBuilderAddress(env.TRADE_USER_VENUE_BUILDER_ADDRESS),
        referralCode: parseReferralCode(env.TRADE_USER_VENUE_REFERRAL_CODE),
        slippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
        spreadLimitBps: env.TRADE_MARKET_SPREAD_LIMIT_BPS,
        closeSlippageBps: env.TRADE_CLOSE_SLIPPAGE_BPS,
        instantOrderMaxQuote: parseInstantOrderMaxQuote(env.TRADE_INSTANT_ORDER_MAX_QUOTE),
        ordersPageMax: parseOrdersPageMax(env.TRADE_USER_VENUE_ORDERS_PAGE_MAX),
        scheduledCancelTimeouts: env.TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC,
        eligibility: { level: eligibilityLevel },
        builderFeesAt: async (at) => (await builderFeesAt(sql, at)).book,
        now: () => new Date(),
        ...(signerRecovery ? { recoverSigner: signerRecovery.recover } : {}),
        feeDiscounts: {
          rankBps: async (userId) => {
            try {
              return (await perks.perksOf(userId)).feeDiscountBps;
            } catch {
              return null;
            }
          },
          coupons: null,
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
  registerInternalRealised(app, {
    realised: { venue: userVenue ? () => userVenue.venue() : null, store: userVenueStore, now: () => new Date() },
    secret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
  });
  registerClosingApproval(app, {
    isClosingApproval: async (userId, asked) =>
      (await Promise.all(userVenueDoors.map((door) => door.isClosingApproval(userId, asked)))).some((is) => is),
    secret: env.INTERNAL_SERVICE_SECRET,
    s2s: doorS2s,
  });
  const venueConverts = userVenueRouter
    ? new VenueConverts({
        store: new SqlConvertQuoteStore(sql),
        now: () => new Date(),
        enabled: env.TRADE_CONVERT_ENABLED,
        windowMs: env.TRADE_CONVERT_ACCEPT_WINDOW_MS,
        slippageCapBps: env.TRADE_MARKET_SLIPPAGE_CAP_BPS,
        cashLeg: createCashLegClient(env.BANK_URL),
      })
    : null;

  const dayLinesPaceMs = parseDayLinesPace(env.TRADE_VENUE_DAY_LINES_PACE_MS);
  const keptDayLines =
    userVenue && dayLinesPaceMs !== null
      ? new VenueDayLines({ door: userVenue, store: new SqlDayLineStore(sql), now: () => new Date(), paceMs: dayLinesPaceMs })
      : null;
  const dayLines: DayLinesReader = keptDayLines ?? NO_DAY_LINES;

  function readDayLinesAhead(lines: VenueDayLines, paceMs: number): void {
    let open = 0;
    setInterval(() => {
      // a market whose history isn't ready yet keeps its answer back for seconds, and the others don't wait for it
      if (open >= DAY_LINES_AT_ONCE) return;
      open += 1;
      lines
        .tick()
        .catch((err: unknown) =>
          process.stderr.write(`${JSON.stringify({ level: 'warn', msg: 'trade.venue_day_lines.read_failed', message: String(err) })}\n`),
        )
        .finally(() => {
          open -= 1;
        });
    }, paceMs).unref();
  }

  /** On a test stack without the wallet service, the wallets they signed with here are all that is known. */
  const signedWallets = {
    walletsOf: async (userId: string) => {
      const signed = await Promise.all(
        userVenueDoors.map(async (door) => userVenueStore.ownerSignedAccounts(userId, (await door.venue()).venue.id)),
      );
      return { made: null, connected: [...new Set(signed.flat().map((account) => account.owner))] };
    },
  };

  async function startAtBoot(): Promise<void> {
    if (keptDayLines && dayLinesPaceMs !== null) readDayLinesAhead(keptDayLines, dayLinesPaceMs);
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
        const venue = await door.venue();
        if (venue.venue.proofLevel !== 'simulator') void auditPublicTestAgentKeys(sql, venue);
      } catch (err) {
        if (err instanceof VenueRefusalError && ['test_venue_outside_test', 'real_money_locked'].includes(err.refusal.code)) throw err;
        if (err instanceof UserVenueDoorError && err.code === 'trade.public_agent_key_seed') throw err;
        process.stderr.write(
          `${JSON.stringify({ level: 'warn', msg: 'trade.user_venue.unreachable_at_boot', message: err instanceof Error ? err.message : String(err) })}\n`,
        );
      }
    }
  }

  return {
    userVenueDoors,
    partnerDesk,
    groups: partnerDesk && userVenue ? partnerDesk.groups(userVenue) : null,
    venueLeft: (userId: string) => readVenueLeft({ doors: userVenueDoors, wallets: walletConnection ?? signedWallets }, userId),
    ownWallets: new OwnWallets({
      doors: userVenueDoors,
      signed: userVenueStore,
      connection: walletConnection,
      appEnv: process.env.APP_ENV,
      now: () => new Date(),
    }),
    userVenue,
    userVenueRouter,
    userVenueStore,
    venueListings,
    venueDelistingNotices,
    venueConverts,
    dailyLossStore,
    personDays,
    coolDownStore,
    tradeLimitStore,
    dayLines,
    startAtBoot,
  };
}

const SignedAgentApprovalRow = z.object({
  user_id: z.string(),
  business_key: z.string(),
  owner: z.string().nullable(),
  sub_account: z.string().nullable(),
  agent_address: z.string().nullable(),
  agent_name: z.string().nullable(),
});

async function auditPublicTestAgentKeys(sql: Sql, venue: Awaited<ReturnType<UserVenueDoor['venue']>>): Promise<void> {
  try {
    const rows = SignedAgentApprovalRow.array().parse(
      await sql`
      SELECT user_id, business_key,
        prepared #>> '{account,owner}' AS owner,
        prepared #>> '{account,subAccount}' AS sub_account,
        lower(prepared #>> '{intent,agentAddress}') AS agent_address,
        coalesce(prepared #>> '{intent,agentName}', '') AS agent_name
      FROM trade.user_venue_actions
      WHERE venue_id = ${venue.venue.id} AND kind = 'approve_agent' AND signature IS NOT NULL`,
    );
    const matched: Array<{
      userId: string;
      owner: string;
      subAccount: string | null;
      agentAddress: string;
      agentName: string;
      kind: string;
    }> = [];
    for (const r of rows) {
      if (!r.owner || !r.agent_address) continue;
      // One row is about 75 ms of key derivation, so other work gets its turn between rows.
      await nextTurn();
      const kind = publicTestAgentApprovalKind({
        userId: r.user_id,
        owner: r.owner,
        businessKey: r.business_key,
        agentAddress: r.agent_address,
      });
      if (kind !== null) {
        matched.push({
          userId: r.user_id,
          owner: r.owner.toLowerCase(),
          subAccount: r.sub_account ? r.sub_account.toLowerCase() : null,
          agentAddress: r.agent_address.toLowerCase(),
          agentName: r.agent_name ?? '',
          kind,
        });
      }
    }
    if (matched.length === 0) return;
    const nowMs = Date.now();
    const liveByAccount = new Map<string, Set<string>>();
    let stillLiveOnVenue = 0;
    for (const m of matched) {
      const accountKey = `${m.owner}\u0000${m.subAccount ?? ''}`;
      let live = liveByAccount.get(accountKey);
      if (!live) {
        const listed = (await venue.agents({ venueId: venue.venue.id, owner: m.owner, subAccount: m.subAccount })).value;
        live = new Set(listed.filter((a) => a.validUntil === null || a.validUntil.getTime() > nowMs).map((a) => a.address.toLowerCase()));
        liveByAccount.set(accountKey, live);
      }
      if (live.has(m.agentAddress)) {
        stillLiveOnVenue += 1;
        process.stderr.write(
          `${JSON.stringify({
            level: 'warn',
            msg: 'trade.public_agent_key_still_approved',
            venueId: venue.venue.id,
            owner: m.owner,
            subAccount: m.subAccount,
            agentAddress: m.agentAddress,
            agentName: m.agentName,
            kind: m.kind,
            action: 'revoke_agent',
          })}\n`,
        );
      }
    }
    process.stderr.write(
      `${JSON.stringify({
        level: 'info',
        msg: 'trade.public_agent_key_audit',
        venueId: venue.venue.id,
        approvedUnderPublicSeed: matched.length,
        stillLiveOnVenue,
      })}\n`,
    );
  } catch (err) {
    process.stderr.write(
      `${JSON.stringify({
        level: 'warn',
        msg: 'trade.public_agent_key_audit_failed',
        venueId: venue.venue.id,
        message: err instanceof Error ? err.message : String(err),
      })}\n`,
    );
  }
}
