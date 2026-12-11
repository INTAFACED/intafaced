import Fastify from 'fastify';
import { createProtocolEscrowReader, parseContractEscrowTokens } from './contract-escrow.js';
import postgres from 'postgres';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { buildEdgeContext } from './edge-context.js';
import { JetStreamEventBus } from '@intafaced/events';
import { env } from './env.js';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { installP2pS2sRawBody, p2pInternalServiceOf } from './s2s-auth.js';
import { registerTestAgeDoor, testAgeDoorOpen } from '@intafaced/service-kit';
import { type SweepPassHanded, registerSweepDoor, sweepPasses } from './sweep-door.js';
import { ageTakeQuote } from './test-age-door.js';
import { registerClosureCheck } from './closure/closure-check.js';
import {
  P2pService,
  publishedDisputeEscalationRecheckSeconds,
  publishedDisputeSlaSeconds,
  publishedEscrowDeadlineSeconds,
  publishedInstrumentRetentionDays,
  publishedPaymentDeadlineSeconds,
  publishedReleaseDeadlineSeconds,
  publishedSweepIntervalSeconds,
} from './p2p-service.js';
import { InstrumentService } from './instrument-service.js';
import { describeLimits, limitsConfigured, offerLimitsFromEnv, offerLimitsPosture } from './merchant-limits.js';
import { createLedgerClient } from './ledger-client.js';
import { createAffiliateAccrueClient } from './affiliate-accrue.js';
import { createAffiliatePayoutClient } from './affiliate-payout.js';
import { createIdentityCounterpartyState, unconfiguredCounterpartyState } from './counterparty-state.js';
import type { MerchantStatus } from './merchant-programme.js';
import { programmeVouch, reputationOnPublicDoor } from './merchant-programme.js';
import { MerchantService } from './merchant-service.js';
import { createIdentityApprovalClient, unwiredApprovalConsumer } from './action-approval-consume.js';
import { createTakeStepUp } from './take-step-up.js';
import { createReleaseStepUp } from './release-step-up.js';
import { createInstrumentStepUp } from './instrument-step-up.js';
import { createIdentityHolderNameRule } from './holder-name.js';
import { createIdentityPublicProfile } from './public-profile.js';
import { OpsReads } from './ops/ops-reads.js';
import { createP2pRouter, type P2pRouter } from './router.js';
import { BlockRfqService } from './block-rfq.js';
import { SqlBlockQuoteStore } from './block-rfq-store.js';
import { isModerationConfigured, parseModeratorUserIds } from './moderation-auth.js';
import { moderationOnPublicDoor } from './moderation-honesty.js';
import { P2pErasure } from './erasure.js';
import { assertNoLocalTestFixtures } from '@intafaced/config';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { instrumentKeyHealth } from './instrument-key-provider.js';
import { parseVerificationLimits } from './verification-limits.js';
import { parseActiveOrderCap, parseBuyerCancelLimit, parsePairLimits } from './take-limits.js';
import { parseReminderPolicy } from './seller-reminders.js';
import { parseToleranceBps } from './amount-mismatch.js';
import { parseAdContentRules } from './ad-content-rules.js';
import { parsePostingThresholds } from './posting-eligibility.js';
import { AdvertiserTermsAcceptances, advertiserTermsVersion, createAdvertiserTerms } from './advertiser-terms.js';
import { createLocalTestKeyProvider } from './local-test-kms.js';
import { createLocalTestReferencePrices } from './local-test-reference.js';
import { parsePriceGuardBps } from './price-guard.js';
import { registerTestReferenceDoor } from './test-reference-door.js';
import { createIdentityContactReader, createTakeGate, unwiredContactReader } from './take-eligibility.js';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

assertNoLocalTestFixtures(process.env);
const testAgeDoor = testAgeDoorOpen(process.env);

/**
 * svc-p2p — peer-to-peer trading with escrow (§6.2).
 *
 * Two things start here that are not optional, and both are the same promise
 * from different ends:
 *
 *   · the TIMEOUT sweep, which acts on any trade whose deadline has passed
 *     (re-drive / refund / open dispute / escalate-and-rearm — never auto-rule
 *     a disputed release; that holds until a human moderator decides);
 *   · the SETTLEMENT sweep, which posts any resolution that was decided but
 *     not yet acted on (decide-then-post; late is OK, unexecuted is not).
 *
 * Together they keep funds from stranding without a path: every non-disputed
 * live clock eventually disposes or re-drives; every committed decision is
 * re-posted until stamped. Disputed escrow is held on purpose until a natural
 * person rules. If this process does not run the sweeps, the other states can
 * strand — so they are started before the HTTP listener, not after.
 */

const sql = postgres(env.DATABASE_URL, {
  max: env.DATABASE_POOL_MAX,
  ssl: env.DATABASE_SSL ? 'require' : false,
  connection: { search_path: 'p2p,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM p2p.p2p_trades LIMIT 1`.catch(() => {
  throw new Error('p2p schema is missing — run migrations before starting svc-p2p');
});
await sql`SELECT 1 FROM p2p.block_quotes LIMIT 1`.catch(() => {
  throw new Error('p2p.block_quotes is missing — run migrations before starting svc-p2p');
});

const bus = await JetStreamEventBus.connect({
  servers: env.NATS_URL,
  producer: env.SERVICE_NAME,
  streamPrefix: env.NATS_STREAM_PREFIX,
  ownedStreams: ['p2p'],
});

const s2s = s2sFromEnv(env, 'svc-p2p');
const s2sKey = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
const ledger = createLedgerClient(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, { s2s: s2sKey });
const doorS2s = s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined;

const instrumentKeyProvider = createLocalTestKeyProvider(process.env);
const instrumentKey = instrumentKeyHealth(instrumentKeyProvider?.kind);

const instruments = new InstrumentService(sql, {
  retentionDays: publishedInstrumentRetentionDays(env.P2P_INSTRUMENT_RETENTION_DAYS),
  keyProvider: instrumentKeyProvider,
  ...(env.IDENTITY_URL ? { holderNames: createIdentityHolderNameRule(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) } : {}),
});

const offerLimits = offerLimitsFromEnv(env);
const limitPosture = describeLimits(offerLimits);

const testReferencePrices = createLocalTestReferencePrices(process.env);
const p2p: P2pService = new P2pService(sql, ledger, bus, {
  instruments,
  feeBps: env.P2P_FEE_BPS,
  tradingEnabled: env.P2P_TRADING_ENABLED,
  offerLimits,
  appealReviewHours: env.P2P_APPEAL_REVIEW_HOURS,
  followerNoticesPerDay: env.P2P_FOLLOWER_NOTICES_PER_DAY,
  reviewEditWindowSeconds: env.P2P_REVIEW_EDIT_WINDOW_SECONDS,
  exportPolicy: {
    maxRangeDays: env.P2P_EXPORT_MAX_RANGE_DAYS,
    maxRows: env.P2P_EXPORT_MAX_ROWS,
    exportDailyQuota: env.P2P_EXPORT_DAILY_QUOTA,
    receiptDailyQuota: env.P2P_RECEIPT_DAILY_QUOTA,
    receiptPerTradeQuota: env.P2P_RECEIPT_PER_TRADE_QUOTA,
  },
  merchantStatusOf: async (userId: string): Promise<MerchantStatus | null> => (await merchants.get(userId))?.status ?? null,
  affiliateAccrue: env.IDENTITY_URL ? createAffiliateAccrueClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) : undefined,
  affiliatePayout: env.IDENTITY_URL ? createAffiliatePayoutClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) : undefined,
  counterpartyState: env.IDENTITY_URL
    ? createIdentityCounterpartyState(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)
    : unconfiguredCounterpartyState(),
  verificationLimits: parseVerificationLimits(env.P2P_VERIFICATION_LIMITS),
  securityChangeLockSeconds: env.P2P_SECURITY_CHANGE_LOCK_SECONDS,
  takeLimits: {
    activeOrderCap: parseActiveOrderCap(env.P2P_ACTIVE_ORDER_CAP),
    pairLimits: parsePairLimits(env.P2P_PAIR_LIMITS),
    buyerCancels: parseBuyerCancelLimit(env.P2P_BUYER_CANCEL_LIMIT, env.P2P_BUYER_CANCEL_WINDOW_HOURS),
  },
  reminders: parseReminderPolicy(env.P2P_REMIND_WAIT_SECONDS, env.P2P_REMIND_MAX),
  offerEditsPerDay: parseActiveOrderCap(env.P2P_OFFER_EDITS_PER_DAY),
  shareLinkMaxSeconds: parseActiveOrderCap(env.P2P_SHARE_LINK_MAX_SECONDS),
  mismatchToleranceBps: parseToleranceBps(env.P2P_MISMATCH_TOLERANCE_BPS),
  advertiserTerms: createAdvertiserTerms({
    acceptances: new AdvertiserTermsAcceptances(sql),
    version: advertiserTermsVersion(env.P2P_ADVERTISER_TERMS_VERSION),
  }),
  sellBalanceAtPost: env.LEDGER_CUSTODY_LAYER === 'on',
  ledgerEscrow: env.LEDGER_CUSTODY_LAYER === 'on',
  adContentRules: parseAdContentRules(env.P2P_AD_CONTENT_RULES),
  postingThresholds: parsePostingThresholds(env.P2P_POSTING_THRESHOLDS),
  adMaxMethods: parseActiveOrderCap(env.P2P_AD_MAX_METHODS),
  deadlines: {
    escrowSeconds: publishedEscrowDeadlineSeconds(env.P2P_ESCROW_DEADLINE_SECONDS),
    paymentSeconds: publishedPaymentDeadlineSeconds(env.P2P_PAYMENT_DEADLINE_SECONDS),
    releaseSeconds: publishedReleaseDeadlineSeconds(env.P2P_RELEASE_DEADLINE_SECONDS),
    disputeSeconds: publishedDisputeSlaSeconds(env.P2P_DISPUTE_SLA_SECONDS),
    escalationRecheckSeconds: publishedDisputeEscalationRecheckSeconds(env.P2P_DISPUTE_ESCALATION_RECHECK_SECONDS),
  },
  referencePrices: testReferencePrices,
  priceMaxDeviationBps: parsePriceGuardBps(env.P2P_PRICE_MAX_DEVIATION_BPS),
});

const erasure = new P2pErasure(sql);

const moderatorUserIds = parseModeratorUserIds(env.P2P_MODERATOR_USER_IDS);

const merchants: MerchantService = new MerchantService(sql, p2p);

const blockRfq = new BlockRfqService(new SqlBlockQuoteStore(sql), {
  isTradingEnabled: () => p2p.isTradingEnabled(),
});

const takeGate = createTakeGate({
  contact: env.IDENTITY_URL ? createIdentityContactReader({ identityUrl: env.IDENTITY_URL }) : unwiredContactReader(),
});

const actionApprovals = env.IDENTITY_URL
  ? createIdentityApprovalClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)
  : unwiredApprovalConsumer();

const takeStepUp = createTakeStepUp({ sql, approvals: actionApprovals });
const releaseStepUp = createReleaseStepUp({ sql, approvals: actionApprovals });
const instrumentStepUp = createInstrumentStepUp({ sql, approvals: actionApprovals });

const contractEscrow = {
  tokens: parseContractEscrowTokens(env.P2P_CONTRACT_ESCROW_TOKENS),
  disputeWindowSeconds: env.P2P_CONTRACT_ESCROW_DISPUTE_WINDOW_SECONDS ?? null,
  reader: env.PROTOCOL_URL ? createProtocolEscrowReader({ protocolUrl: env.PROTOCOL_URL }) : null,
};

export const appRouter = createP2pRouter(
  p2p,
  instruments,
  erasure,
  {
    moderatorUserIds,
    offerLimits,
    blockRfq,
    approvals: actionApprovals,
    instrumentKeyProvider: instrumentKey.instrumentKeyProvider,
    opsReads: new OpsReads(sql),
    disputeResolveRequiresApproval: env.P2P_DISPUTE_RESOLVE_REQUIRES_APPROVAL,
    takeGate,
    takeStepUp,
    releaseStepUp,
    instrumentStepUp,
    contractEscrow,
    ...(env.IDENTITY_URL ? { publicProfile: createIdentityPublicProfile(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) } : {}),
  },
  merchants,
);
export type AppRouter = typeof appRouter;

const edgeContext = buildEdgeContext(env);

const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000 });
installP2pS2sRawBody(app);
registerClosureCheck(app, { sql, secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });
registerTestAgeDoor(app, {
  open: testAgeDoor,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  subjects: { take_quote: ageTakeQuote(sql) },
  installRawBody: false,
});
registerTestReferenceDoor(app, { source: testReferencePrices, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s });

const moderationPublic = moderationOnPublicDoor(isModerationConfigured(moderatorUserIds));

app.get('/health', async () => ({
  ok: true,
  service: env.SERVICE_NAME,
  ...moderationPublic,
  offerLimitsConfigured: limitsConfigured(offerLimits),
  offerLimitsPosture: offerLimitsPosture(offerLimits),
  ...instrumentKey,
}));
app.get('/ready', async () => ({
  ready: true,
  tradingEnabled: env.P2P_TRADING_ENABLED,
  ...moderationPublic,
  offerLimitsConfigured: limitsConfigured(offerLimits),
  offerLimitsPosture: offerLimitsPosture(offerLimits),
  ...instrumentKey,
}));

app.get('/internal/escrow-integrity', async (req, reply) => {
  if (p2pInternalServiceOf(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s) === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'p2p.unauthenticated' });
  }
  const result = await p2p.escrowIntegrity();
  if (!result.ok) reply.status(500);
  return result;
});

app.get('/internal/moderation-backlog', async (req, reply) => {
  if (p2pInternalServiceOf(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s) === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'p2p.unauthenticated' });
  }
  return p2p.moderationBacklog();
});

app.get<{ Params: { userId: string } }>('/internal/reputation/:userId', async (req, reply) => {
  if (p2pInternalServiceOf(req, env.INTERNAL_SERVICE_SECRET, env.INTERNAL_SERVICE_BODY_BIND, doorS2s) === null) {
    return reply.code(401).send({ error: 'service credentials required', code: 'p2p.unauthenticated' });
  }
  const snapshot = await p2p.reputationOf(req.params.userId);
  const record = await merchants.get(req.params.userId);
  return reputationOnPublicDoor(snapshot, programmeVouch(record?.status, true));
});

async function sweep(): Promise<SweepPassHanded | null> {
  try {
    const settled = await p2p.sweepSettlements(100);
    const swept = await p2p.sweepDeadlines(undefined, 100);
    const notices = await p2p.sweepFiatSentNotices(100).catch((err: unknown) => {
      app.log.error({ err, sweep: 'fiat_sent_notice' }, 'p2p buyer-paid notice sweep failed — sellers may not be told yet');
      return { sent: 0, handed: [], failures: [] };
    });
    const reminders = await p2p.sweepReminders(100).catch((err: unknown) => {
      app.log.error({ err, sweep: 'trade_reminder' }, 'p2p seller reminder sweep failed — sellers may not be told yet');
      return { sent: 0, failures: [] };
    });
    const pauses = await p2p.sweepOfferPauses(100).catch((err: unknown) => {
      app.log.error({ err, sweep: 'offer_paused' }, 'p2p ad-paused notice sweep failed — makers may not be told yet');
      return { sent: 0, failures: [] };
    });
    const guarded = await p2p.sweepPriceGuard().catch((err: unknown) => {
      app.log.error({ err, sweep: 'price_guard' }, 'p2p price guard sweep failed — ads outside the band may still be listed');
      return { hidden: 0, restored: 0 };
    });
    if (guarded.hidden > 0 || guarded.restored > 0) app.log.info(guarded, 'p2p price guard hid or restored ads');
    const followers = await p2p.sweepFollowerNotices(100).catch((err: unknown) => {
      app.log.error({ err, sweep: 'follower_notice' }, 'p2p followed-trader notice sweep failed — followers may not be told yet');
      return { sent: 0, handed: [], failures: [] };
    });
    const remarks = await p2p.sweepRemarkCases(100).catch((err: unknown) => {
      app.log.error({ err, sweep: 'remark_case' }, 'p2p remark-case notice sweep failed — reported parties may not be told yet');
      return { sent: 0, failures: [] };
    });
    const affiliateAccruals = await p2p.sweepAffiliateAccruals(100).catch((err: unknown) => {
      app.log.error({ err, sweep: 'affiliate_accrual' }, 'p2p affiliate accrual sweep failed — owed commissions will retry next tick');
      return { accrued: 0, handed: [], failures: [] };
    });

    // Data retention, on the same tick. It runs last on purpose: it only ever
    // touches trades that are already terminal, so it can never take work away
    // from the two sweeps that keep escrow moving.
    const purged = await instruments.purgeExpiredSnapshots(500);
    if (purged.purged > 0) {
      app.log.info({ purged: purged.purged }, 'p2p purged payment details from closed trades past the retention window');
    }

    for (const f of settled.failures) {
      app.log.error({ ...f, sweep: 'settlement' }, 'p2p settlement failed — a decision is committed and the value is late');
    }
    for (const f of notices.failures) {
      app.log.error(
        { ...f, sweep: 'fiat_sent_notice' },
        'p2p buyer-paid notice could not be handed to the bus — the seller is not told yet',
      );
    }
    for (const f of reminders.failures) {
      app.log.error({ ...f, sweep: 'trade_reminder' }, 'p2p seller reminder could not be handed to the bus — the seller is not told yet');
    }
    for (const f of pauses.failures) {
      app.log.error({ ...f, sweep: 'offer_paused' }, 'p2p ad-paused notice could not be handed to the bus — the maker is not told yet');
    }
    for (const f of followers.failures) {
      app.log.error(
        { ...f, sweep: 'follower_notice' },
        'p2p followed-trader notice could not be handed to the bus — the follower is not told yet',
      );
    }
    for (const f of remarks.failures) {
      app.log.error(
        { ...f, sweep: 'remark_case' },
        'p2p remark-case notice could not be handed to the bus — the reported party is not told yet',
      );
    }
    for (const f of affiliateAccruals.failures) {
      app.log.error(
        { ...f, sweep: 'affiliate_accrual' },
        'p2p affiliate accrual could not reach identity — owed commission stays queued for retry',
      );
    }
    for (const f of swept.failures) {
      app.log.error({ ...f, sweep: 'timeout' }, 'p2p timeout sweep could not act on a trade');
    }
    if (swept.escalated > 0) {
      // NOT a retryable failure. These are disputes past their moderator SLA
      // that nobody has ruled on, and the only thing that clears them is a
      // person. Logged every tick on purpose: an alarm that stops sounding
      // because the condition persisted is the alarm that let the old backstop
      // refund seven days of escrow with nobody watching.
      const backlog = await p2p.moderationBacklog();
      app.log.warn({ escalated: swept.escalated, backlog }, 'p2p disputes past the moderator SLA — escrow held, awaiting a human ruling');
    }
    return { fiatSentNotices: notices.handed, followerNotices: followers.handed };
  } catch (err) {
    app.log.error({ err }, 'p2p sweep failed');
    return null;
  }
}

const sweeps = sweepPasses(sweep);
registerSweepDoor(app, { secret: env.INTERNAL_SERVICE_SECRET, s2s: doorS2s, pass: sweeps.pass });

const sweepTimer = setInterval(() => void sweeps.tick(), publishedSweepIntervalSeconds(env.P2P_SWEEP_INTERVAL_SECONDS) * 1000);
sweepTimer.unref();
await sweeps.tick();

await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req }) => edgeContext(req),
  } satisfies FastifyTRPCPluginOptions<P2pRouter>['trpcOptions'],
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT, tradingEnabled: env.P2P_TRADING_ENABLED, feeBps: env.P2P_FEE_BPS }, 'svc-p2p ready');

app.log[limitPosture.level]({ offerLimits: limitPosture.summary }, limitPosture.summary);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      clearInterval(sweepTimer);
      await app.close();
      await bus.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
