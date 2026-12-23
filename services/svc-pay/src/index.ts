import { randomUUID } from 'node:crypto';
import { assertNoLocalTestFixtures, edgeTrustFromEnv } from '@intafaced/config';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { createIdentityOperationDecisionClient } from '@intafaced/contracts/operation-identity-client';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { s2sFromEnv } from '@intafaced/contracts/s2s-env';
import { mergeRouters, router } from '@intafaced/contracts/trpc';
import { registerProcessHooks, startTelemetry } from '@intafaced/telemetry';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import Fastify from 'fastify';
import postgres from 'postgres';
import { createIdentityApprovalClient, unwiredApprovalConsumer } from './action-approval-consume.js';
import { registerMerchantWatchMetricsRoutes } from './agents/merchant-watch-metrics-routes.js';
import { createMerchantWatchMetricsStore } from './agents/merchant-watch-metrics-store.js';
import { registerClosureCheckRoute, runPayClosureCheck } from './closure-check.js';
import { roleOnMerchantForUser } from './control/access.js';
import { registerCustodyOpenItemsRoute } from './custody/deposits/open-items-route.js';
import { CustodyOpenItems } from './custody/deposits/open-items.js';
import { custodyDepositRecords } from './custody/deposits/records.js';
import { registerCustodyDepositRoutes } from './custody/deposits/routes.js';
import { createSandboxFundsRouter } from './developer-sandbox-funds/router.js';
import { loadSandboxFundSettings } from './developer-sandbox-funds/settings.js';
import { env } from './env.js';
import { createFounderAuthority } from './founder-authority.js';
import { drainPendingIdentityIntents } from './identity-intents.js';
import { createWithdrawalLimitsRouter } from './limits/change-router.js';
import { loadWithdrawalLimitMode } from './limits/config.js';
import { createCustomerLimitsRouter } from './limits/customer-router.js';
import { createIdentityLimitOverrideClient } from './limits/identity-override.js';
import { createIdentityKycTierClient } from './limits/identity-tier.js';
import { createWithdrawalLimitReader } from './limits/reader.js';
import { createSqlLimitSource } from './limits/source.js';
import { MerchantAccountControls } from './merchant-account-controls.js';
import { registerMerchantMfaRuleRoute } from './merchant-mfa-rule-route.js';
import { mfaRuleForUser } from './merchant-ops/security.js';
import { registerMerchantEmailInviteRoutes } from './merchant-ops/team-email-claim-routes.js';
import { claimEmailTeamInvites } from './merchant-ops/team-email-claim.js';
import { loadTeamEmailInviteLimit } from './merchant-ops/team-email.js';
import { registerOwnerPayScopeRoute } from './merchant-owner-pay-scopes.js';
import { registerPayStepUpGrantRoute } from './merchant-pay-step-up-grant.js';
import { createMerchantStateRouter } from './merchant-state-router.js';
import { assertOwnerPayScopeStillGranted, ownedMerchantFromSql, teamMerchantStatusesFromSql } from './owner-pay-grant-recheck.js';
import { readPayWatermark, registerRestoreWatermarkRoute } from './restore-watermark.js';
import { refuseSandboxKeyCalls } from './sandbox-key-fence.js';
import { recordOwned, registerSupportRecordOwnershipRoute } from './support-record-ownership.js';
import { registerSupportWithdrawalDestinationsRoute, withdrawalDestinations } from './support-withdrawal-destinations.js';
import { registerWithdrawalAddressRoute, withdrawalAddresses } from './withdrawal-addresses.js';
import { createWorkItemsRouter, payoutWaitingFromSql } from './work-items.js';

registerProcessHooks(
  startTelemetry({
    serviceName: env.SERVICE_NAME,
    endpoint: env.OTEL_EXPORTER_OTLP_ENDPOINT,
    enabled: env.OTEL_ENABLED,
    environment: env.APP_ENV,
  }),
);

assertNoLocalTestFixtures(process.env);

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

const identityReads = env.IDENTITY_URL
  ? { baseUrl: env.IDENTITY_URL, internalSecret: env.INTERNAL_SERVICE_SECRET, s2s: s2sKey }
  : undefined;
const limitReader = createWithdrawalLimitReader({
  sql,
  source: createSqlLimitSource(),
  mode: loadWithdrawalLimitMode(process.env),
  tierOf: identityReads && createIdentityKycTierClient(identityReads),
  overrideOf: identityReads && createIdentityLimitOverrideClient(identityReads),
});

const actionApprovals = env.IDENTITY_URL
  ? createIdentityApprovalClient(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, s2sKey)
  : unwiredApprovalConsumer();
const founderAuthority = createFounderAuthority({
  identityUrl: env.IDENTITY_URL,
  serviceSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: s2sKey,
});
const identityAdmission = createIdentityOperationDecisionClient({
  owner: 'svc-pay',
  identityUrl: env.IDENTITY_URL,
  secret: env.IDENTITY_ADMISSION_SECRET,
  s2s: s2sKey,
});

export const appRouter = mergeRouters(
  createCustomerLimitsRouter(limitReader),
  createSandboxFundsRouter({ sql, settings: loadSandboxFundSettings(process.env) }),
  createWorkItemsRouter(payoutWaitingFromSql(sql)),
  createMerchantStateRouter(
    new MerchantAccountControls(sql, founderAuthority, (tx, merchantId) => drainPendingIdentityIntents(tx, merchantId, identityAdmission)),
  ),
  router({
    founderAdmin: router({
      limits: createWithdrawalLimitsRouter({ founderAuthority, sql, approvals: actionApprovals, reader: limitReader }),
    }),
  }),
);

const app = Fastify({ logger: { level: env.LOG_LEVEL }, maxParamLength: 5_000, genReqId: () => randomUUID() });
retainRawBody(app);

const edgeContext = createEdgeContext({ secret: env.EDGE_PRINCIPAL_SECRET, ...edgeTrustFromEnv(env), serviceName: env.SERVICE_NAME });
const door = {
  internalSecret: env.INTERNAL_SERVICE_SECRET,
  s2s: s2s.serviceVerifier && s2s.s2sMode ? { verifier: s2s.serviceVerifier, mode: s2s.s2sMode } : undefined,
  installRawBody: false,
};

app.get('/health', async () => ({ ok: true, service: env.SERVICE_NAME }));
app.get('/ready', async () => ({ ready: true }));

const ownedMerchant = ownedMerchantFromSql(sql);
registerPayStepUpGrantRoute(app, { ...door, findRole: (userId, merchantId) => roleOnMerchantForUser(sql, userId, merchantId) });
registerMerchantMfaRuleRoute(app, { ...door, read: (userId) => mfaRuleForUser(sql, userId) });
registerOwnerPayScopeRoute(app, { ...door, findOwnedMerchant: ownedMerchant });
const teamEmailInvite = loadTeamEmailInviteLimit(process.env);
registerMerchantEmailInviteRoutes(app, { ...door, claim: (input) => claimEmailTeamInvites(sql, input, teamEmailInvite?.ttlMs) });

registerRestoreWatermarkRoute(app, { ...door, read: () => readPayWatermark(sql) });
registerClosureCheckRoute(app, { ...door, check: (input) => runPayClosureCheck(sql, input) });
registerSupportRecordOwnershipRoute(app, { ...door, owned: (input) => recordOwned(sql, input) });
registerSupportWithdrawalDestinationsRoute(app, { ...door, destinations: (input) => withdrawalDestinations(sql, input) });
registerWithdrawalAddressRoute(app, { ...door, addresses: (input) => withdrawalAddresses(sql, input) });

const custodyOpenItems = new CustodyOpenItems({ sql });
registerCustodyOpenItemsRoute(app, { ...door, list: (input) => custodyOpenItems.list(input) });
registerCustodyDepositRoutes(app, { ...door, records: (input) => custodyDepositRecords(sql, input) });

registerMerchantWatchMetricsRoutes(app, {
  ...door,
  store: createMerchantWatchMetricsStore(sql),
  bodyBind: env.INTERNAL_SERVICE_BODY_BIND,
});

const teamStatuses = teamMerchantStatusesFromSql(sql);
await app.register(fastifyTRPCPlugin, {
  prefix: '/trpc',
  trpcOptions: {
    router: appRouter,
    createContext: ({ req }) =>
      refuseSandboxKeyCalls({
        ...edgeContext(req),
        ownerPayGrant: {
          assertStillGranted: (principal, scope) => assertOwnerPayScopeStillGranted(principal, scope, ownedMerchant, teamStatuses),
        },
      }),
    responseMeta({ ctx }) {
      const requestId = ctx?.requestId;
      if (!requestId) return {};
      return { headers: { 'x-request-id': requestId } };
    },
  } satisfies FastifyTRPCPluginOptions<typeof appRouter>['trpcOptions'],
});

await app.listen({ host: env.HTTP_HOST, port: env.HTTP_PORT });
app.log.info({ port: env.HTTP_PORT }, 'svc-pay ready');

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    void (async () => {
      await app.close();
      await sql.end({ timeout: 5 });
      process.exit(0);
    })();
  });
}
