import { loadSweepStaleAfterSeconds } from './custody/sweeps/service.js';
import { registerWithdrawalAddressRoute, withdrawalAddresses } from './withdrawal-addresses.js';
import { randomUUID } from 'node:crypto';
import { MerchantAccountControls } from './merchant-account-controls.js';
import { drainPendingPayoutIdentityIntents } from './payout-admission.js';
import { drainPendingPaymentIdentityIntents } from './payment-admission.js';
import { createPayfacAuthorityGuard, drainPayfacPermissionIntents } from './payfac-authority.js';
import { createFounderAuthority } from './founder-authority.js';
import { ControlService, teamAccessPorts } from './control/index.js';
import { teamReadFromSql } from './merchant-team-read.js';
import { setPaymentFactsReadFailureSink } from './payment-facts-log.js';
import { disputeEvidenceScanEnabled, disputeEvidenceUploadEnabled } from './merchant-ops/dispute-evidence-policy.js';
import { PostgresDisputeCaseStore } from './fraud/dispute-case-store.js';
import { createPayNamespaces } from './namespaces/index.js';
import { createMetricsRuntime, parseSettlementAssets, startMetricsRefresher } from './metrics/index.js';
import { retryAdoptConfig } from './halts/adopt-boot.js';
import { setAutoTripAccountErrorSink } from './halts/autotrip-log.js';
import { loadHaltAutoTripConfig } from './halts/config.js';
import { PayHaltStore } from './halts/store.js';
import { loadTreasuryLimits } from './treasury/config.js';
import { createConversionInventory } from './conversion/inventory.js';
import { ConversionService } from './conversion/service.js';
import { CONVERSION_HOLD_SWEEP_MS, CONVERSION_LATE_FILL_TICK_MS } from './conversion/late-fill-schedule.js';
import { assertConversionBoot, openConversionVenue, readConversionConfig } from './conversion/venue.js';
import { createRegistryReader } from './registries/read-api.js';
import { JetStreamEventBus } from '@intafaced/events';
import { createIdentityLimitOverrideClient } from './limits/identity-override.js';
import { createIdentityKycTierClient } from './limits/identity-tier.js';
import { createIdentityKycGatesClient } from './limits/identity-kyc-gates.js';
import { PAY_WITHDRAWAL_LIMITS_ENV, loadWithdrawalLimitMode } from './limits/config.js';
import { createWithdrawalEligibility, ledgerNegativeBalanceSource } from './withdrawals/eligibility.js';
import { PurchaseHoldService } from './withdrawals/purchase-holds/service.js';
import { WithdrawalApprovalService, approvalMoneyOf } from './withdrawals/approvals/service.js';
import { createWithdrawalApprovalGuards } from './withdrawals/approvals/guard.js';
import { createWithdrawalApprovalRouter } from './withdrawals/approvals/router.js';
import { composeGuards } from './seams/guards.js';
import { AllowlistService } from './withdrawals/allowlist/service.js';
import { createAllowlistGuards } from './withdrawals/allowlist/guard.js';
import { createAllowlistRouter } from './withdrawals/allowlist/router.js';
import { WithdrawalQuoteService } from './withdrawals/quotes/service.js';
import { loadMessageCipher } from './travel-rule/cipher.js';
import { createTravelRuleCustomerRouter } from './travel-rule/customer-router.js';
import { createDepositTravelRuleCustomerRouter } from './custody/deposits/travel-rule.js';
import { TravelRuleService } from './travel-rule/service.js';
import { purchaseHoldSource } from './withdrawals/purchase-holds/source.js';
import { createWithdrawalHistory } from './withdrawals/history.js';
import { createWorkItemsRouter, payoutWaitingFromSql } from './work-items.js';
import { createWithdrawalLimitReader } from './limits/reader.js';
import { createSqlLimitSource } from './limits/source.js';
import { loadCustodyPolicyMode } from './custody/policy/guards.js';
import { buildPayGuards } from './seams/registry.js';
import { loadScreeningReleaseTtl } from './screening/desk-config.js';
import { createScreeningRouter } from './screening/desk-router.js';
import { ScreeningDeskService } from './screening/desk-service.js';
import { resolveMerchantControlsMode } from './control/mode.js';
import { registerTestAgeDoor, testAgeDoorOpen } from '@intafaced/service-kit';
import { assertNoLocalTestFixtures, edgeTrustFromEnv, isExplicitDevOrTestEnv } from '@intafaced/config';
import Fastify from 'fastify';
import postgres from 'postgres';
import { env } from './env.js';
import { readMerchantStarterFee } from './starter-fee.js';
import { registerClosureCheckRoute, runPayClosureCheck } from './closure-check.js';
import { recordOwned, registerSupportRecordOwnershipRoute } from './support-record-ownership.js';
import { registerSupportWithdrawalDestinationsRoute, withdrawalDestinations } from './support-withdrawal-destinations.js';
import { CustodyDepositBook } from './custody/deposits/book.js';
import { CustodyDepositService } from './custody/deposits/service.js';
import { registerCustodyDepositRoutes } from './custody/deposits/routes.js';
import { listIssuedDepositWatches } from './custody/deposits/watches.js';
import { registerOwnerPayScopeRoute } from './merchant-owner-pay-scopes.js';
import { registerPayStepUpGrantRoute } from './merchant-pay-step-up-grant.js';
import { registerMerchantMfaRuleRoute } from './merchant-mfa-rule-route.js';
import { CustodyOpenItems } from './custody/deposits/open-items.js';
import { registerCustodyOpenItemsRoute } from './custody/deposits/open-items-route.js';
import { mfaRuleForUser } from './merchant-ops/security.js';
import { roleOnMerchantForUser } from './control/access.js';
import { assertOwnerPayScopeStillGranted, teamMerchantStatusesFromSql } from './owner-pay-grant-recheck.js';
import { PayError, PayService } from './payment-service.js';
import { loadDestinationHoldSeconds } from './payout-destination-change.js';
import { startPayoutReconciler } from './payout-reconciler.js';
import { resolveWithdrawAdvanceConfig, startWithdrawAdvanceWorker } from './withdrawals/advance-worker.js';
import { UserMoneyService, openWithdrawalHolds } from './user-money-service.js';
import { WalletPay, failClosedWalletPublish } from './wallet/wallet-pay.js';
import { SendOutDoor } from './withdrawals/send-out/door.js';
import { setWithdrawFeeUnboundSink } from './withdrawals/send-out/fee-unbound.js';
import { setLinkOverpaymentSink } from './payment-service/link-overpayment.js';
import { assertWithdrawSignerPosture } from './withdrawals/send-out/signer-posture.js';
import { recordingChainFor } from './rails/recording-chain.js';
import { createLedgerClient, createReceiptAssetPlaces } from './ledger-client.js';
import { BankPayoutAbsentAdapter } from './rails/bank-payout.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { readPartnerTerms } from './partner-terms.js';
import { bankTransferSandboxFromEnv } from './rails/bank-transfer-sandbox.js';
import { readPayerNameMatchRule } from './payer-name/match.js';
import { CryptoNativeAdapter } from './rails/crypto-native.js';
import { RailRegistry } from './rails/registry.js';
import { CryptoChainWatcher, PostgresChainWatcherCursorStore } from './rails/chain-watcher.js';
import { PostgresChainWatcherDeadLetterStore } from './rails/chain-watcher.js';
import { RailHealthProbeLoop } from './rails/rail-health-probe.js';
import { EvmLiveChain } from './rails/evm-chain.js';
import { restoreOpenDepositWatches } from './rails/watch-restore.js';
import { PostgresBroadcastStore } from './rails/broadcast-store.js';
import { PostgresDepositAddressStore } from './rails/deposit-address-store.js';
import { PostgresInboundTransferStore } from './rails/inbound-transfer-store.js';
import { PostgresRestIdempotencyStore } from './rest-idempotency.js';
import { MerchantWebhookService, PostgresMerchantWebhookStore } from './merchant-webhooks.js';
import {
  assertRailPosture,
  defaultChainFor,
  railPostureStatus,
  selectPublicCheckoutRail,
  shouldRegisterCardSandbox,
  testAcquirerSwitchesAllowed,
} from './rails/posture.js';
import { createPayRouter } from './router.js';
import { createSandboxFundsRouter } from './developer-sandbox-funds/router.js';
import { loadSandboxFundSettings } from './developer-sandbox-funds/settings.js';
import { readMerchantTerms } from './merchant-portal/terms.js';
import { createIdentityApprovalClient, unwiredApprovalConsumer } from './action-approval-consume.js';
import { payChainReadyHonesty } from './ready-honesty.js';
import { MerchantPayoutDestinationStore } from './merchant-payout-destination.js';
import { createAffiliateAccrueClient } from './affiliate-accrue.js';
import { createAffiliatePayoutClient } from './affiliate-payout.js';
import { MerchantStateService } from './merchant-state-service.js';
import { createMerchantStateRouter } from './merchant-state-router.js';
import { KybService } from './kyb-service.js';
import { PspModeService, assertNoThirdPartyMoneyLibrary } from './psp-mode.js';
import { createKybPspRouter } from './kyb-router.js';
import { KybEntityTypeService } from './kyb-entity-types.js';
import { KybApplicationService, readKybApplicationDueDays } from './kyb-application.js';
import { KYB_DOC_KEY_ENV, KybDocumentService, parseKybDocKey } from './kyb-documents.js';
import { KybInformationRequestService } from './kyb-information-requests.js';
import { KYB_MALWARE_SCANNER_ENV, openKybMalwareScanner } from './kyb-malware-scan.js';
import { SCREENING_SCREENER_ENV, openScreeningScreener } from './screening/local-test-screener.js';
import { OPENSANCTIONS_API_KEY_ENV, createPayPartyResolver } from './screening/opensanctions-screener.js';
import { SubMerchantService } from './submerchants.js';
import { createSubMerchantRouter } from './submerchant-router.js';
import { createSubscriptionRouter } from './subscription-router.js';
import { registerCheckoutRoutes } from './checkout-page.js';
import { registerPublicPayRest } from './public-rest.js';
import { SubscriptionService, registerSubscriptionCycleRoutes } from './subscriptions/index.js';
import { createMerchantWatchMetricsStore } from './agents/merchant-watch-metrics-store.js';
import { readPayWatermark, registerRestoreWatermarkRoute } from './restore-watermark.js';
import { registerMerchantWatchMetricsRoutes } from './agents/merchant-watch-metrics-routes.js';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { createBankApproverEligibilityClient } from '@intafaced/contracts/bank-approver-eligibility-client';
import { createBankInternalWithdrawalClient } from '@intafaced/contracts/bank-internal-withdrawal-client';
import { createBankSendDestinationClient } from '@intafaced/contracts/bank-send-destination-client';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { createIdentityOperationDecisionClient } from '@intafaced/contracts/operation-identity-client';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { mergeRouters } from '@intafaced/contracts/trpc';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { setIsolationDenialSink } from './isolation-log.js';
import { onCapturedOverCap } from './control/over-cap-signal.js';
import { setOverCapNoticeLogger } from './control/guards.js';
import { registerCaptureReconcileRoutes } from './capture-reconcile-routes.js';
import { drainPasses, registerWebhookDrainDoor } from './webhook-drain-door.js';
import { loadWebhookSecretKey } from './webhook-secret-seal.js';
import { ageWebhookDelivery } from './webhook-test-age.js';
import { setCaptureReconcileLogger } from './capture-reconcile.js';
import { loadTeamEmailInviteLimit } from './merchant-ops/team-email.js';
import { loadWebhookRetryLimit, loadWebhookSettings, testDnsResolver } from './merchant-ops/webhooks.js';
import { systemResolver } from './webhook-url-guard.js';
import { readProductImageRule } from './catalog/image-rules.js';
import { readCheckoutLogoRule } from './checkout-branding/logo-rules.js';
import { registerMerchantEmailInviteRoutes } from './merchant-ops/team-email-claim-routes.js';
import { claimEmailTeamInvites } from './merchant-ops/team-email-claim.js';
import { REFERENCE_RAIL_ROUTING_PROFILES } from './routing/decide.js';
import { parseCheckoutSuccessRates, withSuccessRates } from './routing/success-rates-env.js';
import { feedSandboxChain } from './rails/sandbox-chain-feed.js';
import { fenceSandboxKeyCalls } from './sandbox-key-routing.js';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

assertNoThirdPartyMoneyLibrary();

assertNoLocalTestFixtures(process.env);
const testAgeDoor = testAgeDoorOpen(process.env);

const sql = postgres(env.DATABASE_URL, {
  max: env.DATABASE_POOL_MAX,
  ssl: env.DATABASE_SSL ? 'require' : false,
  connection: { search_path: 'pay,public', application_name: env.SERVICE_NAME },
  onnotice: () => undefined,
});

await sql`SELECT 1 FROM pay.merchants LIMIT 1`.catch((cause) => {
  throw new Error('pay schema is missing — run migrations before starting svc-pay', { cause });
});

const s2s = s2sFromEnv(env, 'svc-pay');
const s2sKey = s2s.signer && s2s.s2sMode ? { signer: s2s.signer, mode: s2s.s2sMode } : undefined;
const ledger = createLedgerClient(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, s2sKey);

const broadcasts = new PostgresBroadcastStore(sql);
const depositAddresses = new PostgresDepositAddressStore(sql);
const inboundTransfers = new PostgresInboundTransferStore(sql);
const watcherCursors = new PostgresChainWatcherCursorStore(sql);
const watcherDeadLetters = new PostgresChainWatcherDeadLetterStore(sql);
const bareChain = defaultChainFor(process.env, broadcasts, undefined, undefined, depositAddresses, inboundTransfers);
const chain = recordingChainFor(bareChain, process.env);

const cryptoRail = new CryptoNativeAdapter({
  chain,
  secret: env.PAY_CRYPTO_WEBHOOK_SECRET,
  minConfirmations: env.PAY_MIN_CONFIRMATIONS,
  toleranceSeconds: env.PAY_WEBHOOK_TOLERANCE_SECONDS,
});
const evidenceDueByLog: { warn: (eventId: string) => void } = { warn: () => undefined };

const bankTransferRail = bankTransferSandboxFromEnv(process.env, env.PAY_WEBHOOK_TOLERANCE_SECONDS);
const payerNameMatchRule = readPayerNameMatchRule(process.env);

const cardRail = shouldRegisterCardSandbox(process.env)
  ? new CardSandboxAdapter({
      secret: env.PAY_CARD_SANDBOX_WEBHOOK_SECRET,
      toleranceSeconds: env.PAY_WEBHOOK_TOLERANCE_SECONDS,
      noteMalformedEvidenceDueBy: (eventId) => evidenceDueByLog.warn(eventId),
    })
  : null;

const rails = new RailRegistry([
  cryptoRail,
  new BankPayoutAbsentAdapter(),
  ...(cardRail ? [cardRail] : []),
  ...(bankTransferRail ? [bankTransferRail] : []),
]);

assertConversionBoot(process.env);
const merchantStarterFee = readMerchantStarterFee(process.env);
const merchantTerms = readMerchantTerms(process.env);
const conversionConfig = readConversionConfig(process.env);
const conversionVenue = openConversionVenue(process.env);
const railPosture = assertRailPosture(rails, { ...process.env, PAY_ALLOW_SANDBOX_RAILS: env.PAY_ALLOW_SANDBOX_RAILS });
const railStatus = railPostureStatus(rails, railPosture.policy);

for (const { railId } of env.PAY_CHECKOUT_RAILS) {
  if (!rails.has(railId)) {
    throw new Error(`PAY_CHECKOUT_RAILS names "${railId}", which is not a registered rail. Registered: ${rails.ids().join(', ')}`);
  }
}

const checkoutSuccessRates = parseCheckoutSuccessRates(env.PAY_CHECKOUT_SUCCESS_RATES, REFERENCE_RAIL_ROUTING_PROFILES);
if (Object.keys(checkoutSuccessRates).length > 0 && !env.PAY_CHECKOUT_RAILS.some(({ railId }) => railId in checkoutSuccessRates)) {
  throw new Error(
    `PAY_CHECKOUT_SUCCESS_RATES names ${Object.keys(checkoutSuccessRates).join(', ')}, none of which is in PAY_CHECKOUT_RAILS (${env.PAY_CHECKOUT_RAILS.map((r) => r.railId).join(', ')})`,
  );
}
const checkoutRoutingProfiles = withSuccessRates(REFERENCE_RAIL_ROUTING_PROFILES, checkoutSuccessRates);

const webhookSettings = loadWebhookSettings(process.env);
const webhookSecretKey = loadWebhookSecretKey(process.env);
if (process.env.PAY_WEBHOOK_TEST_DNS?.trim() && !isExplicitDevOrTestEnv(process.env)) {
  throw new Error('PAY_WEBHOOK_TEST_DNS is a LOCAL TEST setting; svc-pay refuses it outside APP_ENV dev or test');
}
const webhookTestDns = testDnsResolver(process.env.PAY_WEBHOOK_TEST_DNS, systemResolver);
const merchantWebhooks = new MerchantWebhookService(new PostgresMerchantWebhookStore(sql, webhookSecretKey), {
  allowLocalHttp: isExplicitDevOrTestEnv(process.env),
  retryScheduleSeconds: webhookSettings.retryScheduleSeconds ?? null,
  disableAfterSeconds: webhookSettings.disableAfterSeconds ?? null,
});

const payoutDestinations = new MerchantPayoutDestinationStore(sql);
const haltStore = new PayHaltStore(sql, loadHaltAutoTripConfig(process.env), rails);
const identityAdmission = createIdentityOperationDecisionClient({
  owner: 'svc-pay',
  identityUrl: env.IDENTITY_URL,
  secret: env.IDENTITY_ADMISSION_SECRET,
  s2s: s2sKey,
});
const subMerchants = new SubMerchantService(sql, (tx, current) => drainPayfacPermissionIntents(tx, current, identityAdmission));
resolveMerchantControlsMode(process.env.PAY_MERCHANT_CONTROLS, process.env.APP_ENV);
if (process.env[PAY_WITHDRAWAL_LIMITS_ENV]?.trim()) {
  throw new Error(`${PAY_WITHDRAWAL_LIMITS_ENV} is retired: withdrawal limits are set through founderAdmin.limits.change. Unset it.`);
}
const kycTierSource = env.IDENTITY_URL
  ? createIdentityKycTierClient({ baseUrl: env.IDENTITY_URL, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey })
  : undefined;
const kycGatesSource = env.IDENTITY_URL
  ? createIdentityKycGatesClient({ baseUrl: env.IDENTITY_URL, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey })
  : undefined;
const limitOverrideSource = env.IDENTITY_URL
  ? createIdentityLimitOverrideClient({ baseUrl: env.IDENTITY_URL, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey })
  : undefined;
const limitSource = createSqlLimitSource();
const withdrawalLimitReader = createWithdrawalLimitReader({
  sql,
  source: limitSource,
  mode: loadWithdrawalLimitMode(process.env),
  tierOf: kycTierSource,
  overrideOf: limitOverrideSource,
});
const payGuards = buildPayGuards({
  sql,
  ledger,
  rails,
  kycTierOf: kycTierSource,
  kycGatesOf: kycGatesSource,
  kycGatesMode: 'required',
  limitOverrideOf: limitOverrideSource,
  limitSource,
  custodyPolicyMode: loadCustodyPolicyMode(process.env),
  screening:
    openScreeningScreener({
      appEnv: process.env.APP_ENV,
      setting: process.env[SCREENING_SCREENER_ENV],
      openSanctionsApiKey: process.env[OPENSANCTIONS_API_KEY_ENV],
      resolveParty: createPayPartyResolver(sql),
    }) ?? undefined,
});
const conversion = new ConversionService({
  sql,
  ledger,
  guards: payGuards,
  venue: conversionVenue,
  registries: createRegistryReader(sql),
  slippageBps: conversionConfig.slippageBps,
  placingMaxAgeMs: conversionConfig.placingMaxAgeMs,
});
const disputeCases = new PostgresDisputeCaseStore(sql);
const chargebackOutcomeSlots = env.DATABASE_POOL_MAX - 1;
if (chargebackOutcomeSlots < 1) {
  throw new Error('pay.chargeback_outcome_slots: DATABASE_POOL_MAX must leave one connection free of the chargeback outcome lock');
}
let bus: JetStreamEventBus | null = null;
let connecting: Promise<JetStreamEventBus | null> | null = null;
const connectBus = (): Promise<JetStreamEventBus | null> => {
  if (bus) return Promise.resolve(bus);
  connecting ??= JetStreamEventBus.connect({
    servers: env.NATS_URL,
    producer: env.SERVICE_NAME,
    streamPrefix: env.NATS_STREAM_PREFIX,
    ownedStreams: ['pay'],
  })
    .then((connected) => {
      bus = connected;
      void connected.whenClosed().then(() => {
        if (bus === connected) bus = null;
      });
      return connected;
    })
    .catch((err: unknown) => {
      app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'event bus unreachable, deposit credits stay owed');
      return null;
    })
    .finally(() => {
      connecting = null;
    });
  return connecting;
};

const custodyDepositBook = new CustodyDepositBook({
  sql,
  postDeposit: (input) => userMoney.postCustodyDeposit(input),
  reverseDeposit: (input) => userMoney.reverseCustodyDeposit(input),
  registries: createRegistryReader(sql),
  announceCredit: async (credit) => {
    const connected = await connectBus();
    if (!connected) throw new Error('event bus unreachable');
    await connected.publish('payDepositCreditPosted', credit, { idempotencyKey: `pay:deposit-credit:posted:${credit.depositId}` });
  },
  log: (msg, extra) => app.log.warn(extra ?? {}, msg),
});

const pay = new PayService(sql, ledger, rails, {
  custodyDeposits: custodyDepositBook,
  disputeCases,
  chargebackOutcomeSlots,
  guards: payGuards,
  haltStore,
  identityOperationAdmission: identityAdmission,
  identityAuthorityGuard: createPayfacAuthorityGuard(subMerchants),
  payoutDestinations,
  payoutRailWaitMs: env.PAY_PAYOUT_RAIL_WAIT_MS,
  defaultFeeBps: env.PAY_DEFAULT_FEE_BPS,
  partnerFeeBps: env.PAY_PARTNER_FEE_BPS,
  custodyLayer: env.LEDGER_CUSTODY_LAYER,
  valueMovement: railPosture.policy,
  publicCheckoutMovement: railPosture.publicCheckoutPolicy,
  checkoutRails: env.PAY_CHECKOUT_RAILS,
  checkoutRiskBand: env.PAY_CHECKOUT_RISK_BAND,
  routingProfiles: checkoutRoutingProfiles,
  payerNameMatchRule,
  checkoutSessionTtlSeconds: env.PAY_CHECKOUT_SESSION_TTL_SECONDS,
  linkDefaultTtlDays: env.PAY_LINK_DEFAULT_TTL_DAYS,
  linkMaxTtlDays: env.PAY_LINK_MAX_TTL_DAYS,
  checkoutPublicBasePath: env.PAY_PUBLIC_BASE_PATH,
  maxOpenSessionsPerLink: env.PAY_CHECKOUT_MAX_OPEN_SESSIONS,
  affiliateAccrue: env.IDENTITY_URL ? createAffiliateAccrueClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) : undefined,
  affiliatePayout: env.IDENTITY_URL ? createAffiliatePayoutClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey) : undefined,
  afterPaymentEvent: async (event) => {
    await merchantWebhooks.enqueue(event);
    if (event.type === 'payment.captured') {
      await subscriptions.markExecutionSettledForPayment(event.payment.id);
    }
  },
});

const subscriptions = new SubscriptionService(
  sql,
  () => new Date(),
  async (input) => {
    const payment = await pay.createPayment({
      merchantId: input.merchantId,
      amount: input.amount,
      assetId: input.assetId,
      method: 'crypto',
      railAdapter: 'crypto-native',
      metadata: {
        source: 'subscription',
        subscriptionId: input.subscriptionId,
        occurrence: String(input.occurrence),
        customerId: input.customerId,
        subscriptionCycleKey: input.idempotencyKey,
      },
    });
    return { paymentId: payment.id };
  },
  {
    defaultFeeBps: env.PAY_DEFAULT_FEE_BPS,
    resolveMerchantFeeBps: async (merchantId) => (await pay.getMerchant(merchantId)).pricing.feeBps,
    valueMovement: railPosture.policy,
  },
);

const operatorCreditRails: string[] = [];
for (const railId of env.PAY_OPERATOR_CREDIT_RAILS) {
  if (rails.has(railId)) {
    operatorCreditRails.push(railId);
    continue;
  }
  if (railId === 'card-sandbox' && !shouldRegisterCardSandbox(process.env)) {
    continue;
  }
  throw new Error(`PAY_OPERATOR_CREDIT_RAILS names "${railId}", which is not a registered rail. Registered: ${rails.ids().join(', ')}`);
}

const walletChainReader = { confirm: async (): Promise<'down'> => 'down' };
const walletPay = new WalletPay({
  publish: failClosedWalletPublish(),
  openHolds: openWithdrawalHolds(sql),
});

const withdrawSigners = assertWithdrawSignerPosture(process.env);
const sendOut = new SendOutDoor({
  signer: withdrawSigners,
  settleDepth: env.PAY_WITHDRAW_MIN_CONFIRMATIONS ?? null,
  destinations: createBankSendDestinationClient({ bankUrl: env.BANK_URL, secret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }),
});

const purchaseHolds = new PurchaseHoldService({ sql }).guard();
const withdrawalQuotes = new WithdrawalQuoteService({ sql });
const travelRuleCipher = loadMessageCipher(process.env);

const withdrawAdvance = resolveWithdrawAdvanceConfig({
  intervalMs: env.PAY_WITHDRAW_ADVANCE_INTERVAL_MS,
  batchLimit: env.PAY_WITHDRAW_ADVANCE_BATCH_LIMIT,
});

const userMoney = new UserMoneyService(sql, ledger, rails, {
  confirmLater: withdrawAdvance.mode === 'on',
  guards: payGuards,
  claimGuards: composeGuards(createAllowlistGuards(), createWithdrawalApprovalGuards()),
  haltStore,
  operatorCreditRails,
  valueMovement: railPosture.policy,
  wallet: walletPay,
  sendOut,
  chainReader: walletChainReader,
  withdrawalLimits: withdrawalLimitReader,
  withdrawalHistory: createWithdrawalHistory(sql),
  withdrawalEligibility: createWithdrawalEligibility({
    negative_balance: ledgerNegativeBalanceSource(ledger),
    purchase_hold: purchaseHoldSource(purchaseHolds, ledger),
  }),
  purchaseHolds,
  internalSettlement: env.BANK_URL
    ? createBankInternalWithdrawalClient({ bankUrl: env.BANK_URL, secret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey })
    : undefined,
});

const withdrawalApprovals = new WithdrawalApprovalService({
  sql,
  money: approvalMoneyOf(userMoney),
  eligibility: createBankApproverEligibilityClient({ bankUrl: env.BANK_URL, secret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }),
});

const allowlist = new AllowlistService({
  sql,
  eligibility: createBankApproverEligibilityClient({ bankUrl: env.BANK_URL, secret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }),
});
const withdrawalDoor = {
  assertDirectAllowed: async (input: Parameters<typeof allowlist.assertDirectAllowed>[0]) => {
    await allowlist.assertDirectAllowed(input);
    await withdrawalApprovals.assertDirectAllowed(input);
  },
};

const merchantState = new MerchantStateService(sql);

const kyb = new KybService(sql);
const kybEntityTypes = new KybEntityTypeService(sql);
const kybDocuments = new KybDocumentService(sql, kybEntityTypes, parseKybDocKey(process.env[KYB_DOC_KEY_ENV]));
const pspMode = new PspModeService(sql);

const actionApprovals = env.IDENTITY_URL
  ? createIdentityApprovalClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)
  : unwiredApprovalConsumer();

const founderAuthority = createFounderAuthority({
  identityUrl: env.IDENTITY_URL,
  serviceSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: s2sKey,
});

const settlementAssets = parseSettlementAssets(env.PAY_SETTLEMENT_ASSETS);
const metrics = createMetricsRuntime({ sql, pay, trees: subMerchants, rails }, { settlementAssets });
const teamEmailInvite = loadTeamEmailInviteLimit(process.env);

const custodyDroppedReverser = {
  reverseDropped: ({ withdrawalId, expectedAttempt }: { withdrawalId: string; expectedAttempt: number }) =>
    userMoney.reverseDroppedWithdrawal({ withdrawalId, expectedAttempt }),
};

export const appRouter = mergeRouters(
  // trees fence: gateway money paths check PayFac areas (merchant-ownership).
  // One line: isolation composition pin matches this call as a single substring.
  // prettier-ignore
  createPayRouter(pay, rails, userMoney, subMerchants, payoutDestinations, actionApprovals, teamReadFromSql(sql), disputeCases, sql, merchantStarterFee, withdrawalQuotes, withdrawalDoor, merchantTerms),
  createWithdrawalApprovalRouter(withdrawalApprovals),
  createSandboxFundsRouter({ sql, settings: loadSandboxFundSettings(process.env) }),
  createWorkItemsRouter(payoutWaitingFromSql(sql)),
  createAllowlistRouter(allowlist),
  createTravelRuleCustomerRouter(new TravelRuleService({ sql, cipher: travelRuleCipher })),
  createDepositTravelRuleCustomerRouter({ sql, book: custodyDepositBook, cipher: travelRuleCipher }),
  createScreeningRouter(
    new ScreeningDeskService({ sql, approvals: actionApprovals, releaseTtlSeconds: loadScreeningReleaseTtl(process.env) }),
  ),
  createMerchantStateRouter(
    merchantState,
    new MerchantAccountControls(sql, founderAuthority, async (tx, merchantId) => {
      await drainPendingPayoutIdentityIntents(tx, merchantId, identityAdmission);
      await drainPendingPaymentIdentityIntents(tx, merchantId, identityAdmission);
    }),
  ),
  createKybPspRouter(
    kyb,
    pspMode,
    actionApprovals,
    pay,
    kybEntityTypes,
    new KybApplicationService(sql, kyb, kybEntityTypes, readKybApplicationDueDays(process.env)),
    kybDocuments,
    new KybInformationRequestService(
      sql,
      kybDocuments,
      parseKybDocKey(process.env[KYB_DOC_KEY_ENV]),
      openKybMalwareScanner({ appEnv: process.env.APP_ENV, setting: process.env[KYB_MALWARE_SCANNER_ENV] }),
    ),
  ),
  createSubMerchantRouter(subMerchants, pay, sql),
  createSubscriptionRouter(subscriptions, pay, subMerchants),
  createPayNamespaces({
    founderAuthority,
    metrics,
    registries: { sql, approvals: actionApprovals },
    sql,
    partnerTerms: (merchantId) => readPartnerTerms(rails.list(), merchantId),
    receiptPlaces: createReceiptAssetPlaces(env.LEDGER_URL, env.INTERNAL_SERVICE_SECRET, s2sKey),
    depositSettings: { sql, approvals: actionApprovals },
    depositFreezes: { sql, approvals: actionApprovals, book: custodyDepositBook },
    depositTravelRule: { sql, book: custodyDepositBook, cipher: travelRuleCipher },
    depositOpenItems: { sql },
    categoryPolicy: { sql, approvals: actionApprovals },
    catalog: { sql, imageRule: readProductImageRule(process.env) },
    checkoutBranding: { sql, logoRule: readCheckoutLogoRule(process.env) },
    checkoutMethods: { sql, rails: () => pay.checkoutMethodRails() },
    receivingWallet: {
      sql,
      approvals: actionApprovals,
      holdSeconds: loadDestinationHoldSeconds(process.env.PAY_DESTINATION_HOLD_SECONDS),
    },
    limits: { sql, approvals: actionApprovals, reader: withdrawalLimitReader },
    custody: {
      sql,
      sweepStaleAfterSeconds: loadSweepStaleAfterSeconds(process.env),
      withdrawalCanceller: userMoney,
      droppedReverser: custodyDroppedReverser,
    },
    purchaseHolds: { sql },
    withdrawalQuotes: { sql },
    withdrawalNetworkRules: { sql, approvals: actionApprovals },
    travelRule: { sql, cipher: travelRuleCipher },
    withdrawalReturns: { sql, ledger },
    withdrawalApprovals: { service: withdrawalApprovals },
    allowlist: { service: allowlist },
    starterFee: merchantStarterFee,
    ledger,
    disputeFundsLedger: ledger,
    webhooksAllowLocalHttp: isExplicitDevOrTestEnv(process.env),
    webhookRetry: loadWebhookRetryLimit(process.env),
    webhookSettings,
    webhookResolver: webhookTestDns,
    webhookSecretKey,
    teamEmailInvite,
    disputes: disputeCases,
    pay,
    evidence: {
      uploadEnabled: disputeEvidenceUploadEnabled(process.env),
      scanEnabled: disputeEvidenceScanEnabled(process.env),
    },
    invoiceLinks: pay,
    payHalts: { store: haltStore, merchants: pay, team: teamReadFromSql(sql) },
    treasury: { sql, limits: loadTreasuryLimits(process.env), inventory: createConversionInventory(sql, ledger) },
    control: new ControlService(sql, teamAccessPorts(sql)),
    conversion,
  }),
);
export type { PayRouter } from './router.js';
export type { MerchantStateRouter } from './merchant-state-router.js';
export type { KybPspRouter } from './kyb-router.js';
export type { SubMerchantRouter } from './submerchant-router.js';
export type { SubscriptionRouter } from './subscription-router.js';
export type { PayNamespacesRouter } from './namespaces/index.js';

const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000, genReqId: () => randomUUID() });
app.addHook('onRequest', async (req, reply) => {
  reply.header('x-request-id', req.id);
});
evidenceDueByLog.warn = (eventId) => {
  app.log.warn({ eventId }, 'pay.evidence_due_by_ignored');
};
setIsolationDenialSink((denial) => app.log.warn({ isolation: denial }, 'pay.isolation_denied'));
setPaymentFactsReadFailureSink((event) => app.log.warn(event, 'payment facts unread after commit'));
onCapturedOverCap((signal) => {
  app.log.warn({ event: 'payment.captured_over_cap', ...signal }, 'payment.captured_over_cap');
});
setOverCapNoticeLogger((fields, message) => {
  app.log.warn(fields, message);
});
setCaptureReconcileLogger({
  warn: (fields, message) => {
    app.log.warn(fields, message);
  },
});
setAutoTripAccountErrorSink((event) => app.log.warn({ autotrip: event }, 'pay.halt_autotrip_account_failed'));
void retryAdoptConfig(
  () => haltStore.adoptConfig(),
  (err, attempt) => {
    app.log.warn({ err, attempt }, 'pay.halt_autotrip_adopt_failed');
  },
);

retainRawBody(app);

const custodyOpenItems = new CustodyOpenItems({ sql });
const doorS2s = s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined;
const edgeContext = createEdgeContext({ secret: env.EDGE_PRINCIPAL_SECRET, ...edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));

function publicCheckoutStatus(): { rails: string[]; acceptable: boolean; reason?: string } {
  const configured = env.PAY_CHECKOUT_RAILS.map((r) => r.railId);
  try {
    const adapter = selectPublicCheckoutRail(rails, configured, railPosture.publicCheckoutPolicy);
    return { rails: configured, acceptable: true, reason: `would open on ${adapter.id}` };
  } catch (err) {
    return { rails: configured, acceptable: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

app.get('/ready', async () => ({
  ready: true,
  rails: rails.ids(),
  railModes: Object.fromEntries(rails.list().map((r) => [r.id, r.mode])),
  liveRails: railStatus.live,
  sandboxRails: railStatus.sandbox,
  valueMovement: railStatus.policy,
  chain: payChainReadyHonesty(chain.posture),
  publicCheckout: publicCheckoutStatus(),
}));

await registerCheckoutRoutes(app, pay, { basePath: env.PAY_PUBLIC_BASE_PATH });

registerPayStepUpGrantRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  findRole: (userId, merchantId) => roleOnMerchantForUser(sql, userId, merchantId),
});

registerCustodyOpenItemsRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  list: (input) => custodyOpenItems.list(input),
});

registerMerchantMfaRuleRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  read: (userId) => mfaRuleForUser(sql, userId),
});

registerRestoreWatermarkRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  read: () => readPayWatermark(sql),
});

registerOwnerPayScopeRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  findOwnedMerchant: async (userId) => {
    const rows = await sql<
      Array<{
        id: string;
        user_id: string;
        parent_merchant_id: string | null;
        kyb_status: 'none' | 'pending' | 'approved' | 'rejected';
        status: 'pending' | 'active' | 'suspended' | 'closed';
      }>
    >`
      SELECT id, user_id, parent_merchant_id, kyb_status, status
        FROM pay.merchants WHERE user_id = ${userId} LIMIT 1`;
    const row = rows[0];
    if (!row) return null;
    return {
      id: row.id,
      userId: row.user_id,
      kybStatus: row.kyb_status,
      status: row.status,
      parentMerchantId: row.parent_merchant_id,
    };
  },
});

registerClosureCheckRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  check: (input) => runPayClosureCheck(sql, input),
});

registerSupportRecordOwnershipRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  owned: (input) => recordOwned(sql, input),
});

registerSupportWithdrawalDestinationsRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  destinations: (input) => withdrawalDestinations(sql, input),
});

const custodyDeposits = new CustodyDepositService({ sql, chain, registries: createRegistryReader(sql) });
registerCustodyDepositRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  catalogue: () => custodyDeposits.catalogue(),
  address: (input) => custodyDeposits.address(input),
  records: (input) => custodyDepositBook.records(input),
});

registerWithdrawalAddressRoute(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  installRawBody: false,
  addresses: (input) => withdrawalAddresses(sql, input),
});

registerSubscriptionCycleRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  subscriptions,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  installRawBody: false,
});

registerCaptureReconcileRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  pay,
  mode: env.PAY_CAPTURE_RECONCILE,
  installRawBody: false,
});

registerMerchantEmailInviteRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  claim: (input) => claimEmailTeamInvites(sql, input, teamEmailInvite?.ttlMs),
  installRawBody: false,
});

const merchantWatchMetricsStore = createMerchantWatchMetricsStore(sql);
registerMerchantWatchMetricsRoutes(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  store: merchantWatchMetricsStore,
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
  installRawBody: false,
});

await registerPublicPayRest(app, {
  edgeSecret: env.EDGE_PRINCIPAL_SECRET,
  edgeTrust: edgeTrustFromEnv(env),
  serviceName: env.SERVICE_NAME,
  pay,
  idempotency: new PostgresRestIdempotencyStore(sql),
  webhooks: merchantWebhooks,
  trees: subMerchants,
  teamReads: teamReadFromSql(sql),
  recheckOwnerPayScope: (principal, scope) =>
    assertOwnerPayScopeStillGranted(principal, scope, (userId) => pay.getMerchantByUserId(userId)),
});

let webhookDrainPausedLogged = false;
const webhookPauseCauses = {
  'pay.webhook_retry_policy_unset': 'retry policy',
  'pay.webhook_secret_key_unset': 'signing secret key',
};
const webhookDrains = drainPasses(() => merchantWebhooks.processDue(25));
const webhookDrain = setInterval(() => {
  void webhookDrains
    .tick((err) => {
      app.log.warn({ err }, 'merchant webhook drain failed');
    })
    .then((pass) => {
      if (!pass) return;
      if (pass.sealed) app.log.info({ sealed: pass.sealed }, 'merchant webhooks: stored signing secrets encrypted');
      if (pass.unreadable)
        app.log.error({ unreadable: pass.unreadable }, 'merchant webhooks: signing secret does not open with the key set, delivery held');
      if (pass.paused && !webhookDrainPausedLogged)
        app.log.warn({ code: pass.paused }, `merchant webhooks: no ${webhookPauseCauses[pass.paused]} set, nothing is sent`);
      webhookDrainPausedLogged = Boolean(pass.paused);
    });
}, 15_000);
webhookDrain.unref?.();

registerWebhookDrainDoor(app, {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  pass: () => webhookDrains.pass(),
  installRawBody: false,
});

registerTestAgeDoor(app, {
  open: testAgeDoor,
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: doorS2s,
  subjects: { webhook_delivery: ageWebhookDelivery(sql) },
  installRawBody: false,
});

const lateFillSweep = setInterval(() => {
  void conversion
    .sweepLateFills('late-fill-sweep')
    .then((result) => {
      for (const failure of result.errors) {
        app.log.warn({ conversionId: failure.conversionId, code: failure.code }, 'conversion late-fill lookup failed; retry next tick');
      }
    })
    .catch((err) => {
      app.log.warn({ err }, 'conversion late-fill sweep failed');
    });
}, CONVERSION_LATE_FILL_TICK_MS);
lateFillSweep.unref?.();

const holdSweep = setInterval(() => {
  void conversion.sweepOrphanHolds('hold-sweep').catch((err) => {
    app.log.warn({ err }, 'conversion hold sweep failed');
  });
}, CONVERSION_HOLD_SWEEP_MS);
holdSweep.unref?.();

const payoutReconciler = startPayoutReconciler(
  sql,
  pay,
  { intervalMs: env.PAY_PAYOUT_RECONCILE_INTERVAL_MS, batchLimit: env.PAY_PAYOUT_RECONCILE_BATCH_LIMIT },
  app.log,
);

const withdrawAdvanceWorker = startWithdrawAdvanceWorker(sql, userMoney, withdrawAdvance, app.log);

if (env.PAY_WITHDRAWAL_APPROVAL_SWEEP_MS === undefined) {
  app.log.info(
    'withdrawal approval sweep is off: PAY_WITHDRAWAL_APPROVAL_SWEEP_MS is unset; founderAdmin.withdrawalApprovals.settleDue runs it',
  );
} else {
  const approvalSweep = setInterval(() => {
    void withdrawalApprovals.settleDue('system').catch((err) => {
      app.log.warn({ err }, 'withdrawal approval sweep failed');
    });
  }, env.PAY_WITHDRAWAL_APPROVAL_SWEEP_MS);
  approvalSweep.unref?.();
}

const metricsRefresher = startMetricsRefresher(metrics.projector, {
  onError: (err) => app.log.warn({ err }, 'metrics refresh failed'),
  onFailedKeys: (failed) => app.log.warn({ failed }, 'metrics refresh left merchant-days marked'),
});

await app.register(async (webhookScope) => {
  webhookScope.removeContentTypeParser('application/json');
  webhookScope.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    done(null, body);
  });

  webhookScope.post<{ Params: { railId: string }; Body: string }>('/webhooks/:railId', async (request, reply) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(request.headers)) {
      if (typeof value === 'string') headers[key.toLowerCase()] = value;
    }

    try {
      const delivery = { headers, body: typeof request.body === 'string' ? request.body : '' };
      if (request.params.railId === cryptoRail.id) await feedSandboxChain(bareChain, cryptoRail.verifyWebhook(delivery));
      if (bankTransferRail && request.params.railId === bankTransferRail.id)
        bankTransferRail.receive(bankTransferRail.verifyWebhook(delivery));
      if (cardRail && request.params.railId === cardRail.id) {
        const terms = cardRail.receivePartnerTerms(delivery, { allowed: testAcquirerSwitchesAllowed(process.env) });
        if (terms === 'applied' || terms === 'stale') return reply.code(200).send({ received: true, terms, duplicate: terms === 'stale' });
        if (terms === 'malformed') return reply.code(400).send({ error: 'malformed partner terms report' });
        if (terms === 'refused') return reply.code(403).send({ error: 'TEST partner switches are refused outside dev and test' });
      }
      const outcome = await pay.handleWebhook(request.params.railId, delivery);
      return reply.code(200).send({ received: true, duplicate: outcome.duplicate });
    } catch (err) {
      if (err instanceof PayError && err.code === 'pay.webhook_invalid') {
        reply.header('x-request-id', request.id);
        return reply.code(401).send({ error: 'invalid signature', requestId: request.id });
      }
      if (err instanceof PayError && err.code === 'pay.webhook_unmatched') {
        app.log.warn({ err: err.message, railId: request.params.railId }, 'verified webhook matched no payment');
        return reply.code(202).send({ received: true, matched: false });
      }
      if (err instanceof PayError && err.code === 'pay.webhook_event_conflict') {
        app.log.warn({ err: err.message, railId: request.params.railId }, 'verified webhook reused an event id for a different delivery');
        return reply.code(202).send({ received: true, applied: false, conflict: true });
      }
      throw err;
    }
  });
});

const teamStatuses = teamMerchantStatusesFromSql(sql);
await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req, info }) =>
      fenceSandboxKeyCalls(
        {
          ...edgeContext(req),
          ownerPayGrant: {
            assertStillGranted: (principal, scope) =>
              assertOwnerPayScopeStillGranted(principal, scope, (userId) => pay.getMerchantByUserId(userId), teamStatuses),
          },
        },
        info.calls,
      ),
    responseMeta({ ctx }) {
      const requestId = ctx?.requestId;
      if (!requestId) return {};
      return { headers: { 'x-request-id': requestId } };
    },
  } satisfies FastifyTRPCPluginOptions<typeof appRouter>['trpcOptions'],
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });

let watcher: CryptoChainWatcher | null = null;
if (chain instanceof EvmLiveChain && env.PAY_CRYPTO_WATCHER_ENABLED === 'true') {
  watcher = new CryptoChainWatcher({
    chain,
    secret: env.PAY_CRYPTO_WEBHOOK_SECRET,
    webhookUrl: `http://127.0.0.1:${env.HTTP_PORT}/webhooks/crypto-native`,
    pollIntervalMs: env.PAY_CRYPTO_WATCHER_INTERVAL_MS,
    cursorStore: watcherCursors,
    deadLetters: watcherDeadLetters,
    maxDeliveryAttempts: env.PAY_CRYPTO_WATCHER_MAX_DELIVERY_ATTEMPTS,
    log: (msg, extra) => app.log.info(extra ?? {}, msg),
    onAlive: () => cryptoRail.noteAlive(),
    onObserved: async (items) => {
      for (const item of items) {
        try {
          await custodyDepositBook.receive({
            address: item.address,
            txHash: item.transfer.txHash,
            outputIndex: item.logIndex,
            assetId: item.transfer.assetId,
            amount: item.transfer.amount,
            confirmations: item.transfer.confirmations,
          });
        } catch (err) {
          app.log.warn(
            { err: err instanceof Error ? err.message : String(err), txHash: item.transfer.txHash },
            'custody deposit not recorded',
          );
        }
      }
      await custodyDepositBook.settleOpen();
    },
  });
  const restored = await restoreOpenDepositWatches(
    chain,
    async () => [
      ...(
        await sql<Array<{ id: string; currency: string; address: string | null; rail_ref: string | null; created_at: Date }>>`
          SELECT p.id, p.currency, a.address, p.rail_ref, p.created_at FROM pay.payments p
            LEFT JOIN pay.merchant_receive_addresses a ON a.payment_id = p.id
           WHERE p.rail_adapter = 'crypto-native' AND p.rail_ref IS NOT NULL AND p.status IN ('created', 'authorized')
        `
      ).map((row) => ({
        paymentId: row.id,
        assetId: row.currency,
        createdAt: row.created_at,
        ...(row.address ? { address: row.address } : row.rail_ref ? { recordedAddress: row.rail_ref } : {}),
      })),
      ...(await listIssuedDepositWatches(sql)),
    ],
    (msg, extra) => app.log.warn(extra ?? {}, msg),
  );
  app.log.info({ restored }, 'crypto deposit watches restored');
  watcher.start();
  app.log.info({ intervalMs: env.PAY_CRYPTO_WATCHER_INTERVAL_MS }, 'crypto chain watcher started');
}

const railProbe = new RailHealthProbeLoop(rails.list());
void railProbe.start();

const announceOwedCredits = () =>
  custodyDepositBook
    .announceOwed()
    .catch((err: unknown) => app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'deposit credits not announced'));
void announceOwedCredits();
const creditAnnouncements = setInterval(() => void announceOwedCredits(), 60_000);
creditAnnouncements.unref();
let affiliateAccrualSweepRunning = false;
const runAffiliateAccrualSweep = async () => {
  if (affiliateAccrualSweepRunning) return;
  affiliateAccrualSweepRunning = true;
  try {
    const pass = await pay.sweepAffiliateAccruals(100);
    for (const failure of pass.failures) {
      app.log.warn(
        { settlementId: failure.settlementId, feeEventId: failure.feeEventId, error: failure.error },
        'pay affiliate accrual retry failed; retry next tick',
      );
    }
  } catch (err: unknown) {
    app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'pay affiliate accrual sweep failed');
  } finally {
    affiliateAccrualSweepRunning = false;
  }
};
void runAffiliateAccrualSweep();
const affiliateAccrualSweep = setInterval(() => void runAffiliateAccrualSweep(), 60_000);
affiliateAccrualSweep.unref();
const travelRuleWaits = setInterval(
  () =>
    void custodyDepositBook
      .expireTravelRuleWaits()
      .catch((err: unknown) =>
        app.log.warn({ err: err instanceof Error ? err.message : String(err) }, 'deposit travel-rule waits not checked'),
      ),
  30_000,
);
travelRuleWaits.unref();

if (railStatus.sandbox.length > 0) {
  app.log.warn({ ...railStatus, chain: chain.description, appEnv: railPosture.appEnv }, railStatus.summary);
}
setWithdrawFeeUnboundSink((alert) =>
  app.log.error({ ...alert, alert: 'pay.withdrawal_fee_unbound' }, 'withdrawal fee refused by the ledger'),
);
setLinkOverpaymentSink((alert) =>
  app.log.error({ ...alert, alert: 'pay.link_overpayment' }, 'payment captured past its link: recorded for review'),
);
if (withdrawSigners.testNetworks.size > 0) {
  app.log.warn(
    { networks: [...withdrawSigners.testNetworks], appEnv: withdrawSigners.appEnv, chain: chain.description },
    'TEST withdrawal signer connected: sends out on these networks are TEST sends through the crypto-native rail',
  );
}
if (railPosture.sandboxOverride) {
  app.log.warn(
    { appEnv: railPosture.appEnv, sandboxRails: railStatus.sandbox },
    'PAY_ALLOW_SANDBOX_RAILS=true — sandbox rails may move value in a production-like environment. ' +
      'No user of this deployment is being told anything true about their money leaving the platform.',
  );
}

app.log.info(
  {
    port: env.HTTP_PORT,
    rails: rails.ids(),
    liveRails: railStatus.live,
    valueMovement: railStatus.policy,
    cryptoMode: cryptoRail.mode,
    watcher: watcher !== null,
    trpc: true,
  },
  'svc-pay ready',
);

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      watcher?.stop();
      railProbe.stop();
      clearInterval(lateFillSweep);
      clearInterval(holdSweep);
      clearInterval(creditAnnouncements);
      clearInterval(affiliateAccrualSweep);
      clearInterval(travelRuleWaits);
      payoutReconciler?.stop();
      withdrawAdvanceWorker?.stop();
      metricsRefresher.stop();
      await app.close();
      await bus?.close().catch(() => undefined);
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
