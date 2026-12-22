import { payLedgerOver } from '../../src/ledger-client.js';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { SESSION_SCOPES, type Principal } from '@intafaced/auth';
import { encodePrincipal, mergeRouters, signPrincipalHeader, type Context } from '@intafaced/contracts';
import { MemoryLedger, parseAmount } from '@intafaced/ledger-client';
import { MerchantAccountControls } from '../../src/merchant-account-controls.js';
import { defaultDisputeCaseStore } from '../../src/fraud/dispute-case.js';
import { recordMerchantNotification } from '../../src/merchant-ops/index.js';
import { createFounderAuthority, type FounderAuthority } from '../../src/founder-authority.js';
import { createKybPspRouter } from '../../src/kyb-router.js';
import { KybEntityTypeService } from '../../src/kyb-entity-types.js';
import { KybApplicationService } from '../../src/kyb-application.js';
import { KybService } from '../../src/kyb-service.js';
import { MerchantStateService } from '../../src/merchant-state-service.js';
import { createMerchantStateRouter } from '../../src/merchant-state-router.js';
import { MerchantPayoutDestinationStore } from '../../src/merchant-payout-destination.js';
import { MerchantWebhookService, PostgresMerchantWebhookStore } from '../../src/merchant-webhooks.js';
import { createMetricsRuntime, type MetricsRuntime } from '../../src/metrics/index.js';
import { loadHaltAutoTripConfig } from '../../src/halts/config.js';
import { PayHaltStore } from '../../src/halts/store.js';
import { ControlService } from '../../src/control/service.js';
import { teamAccessPorts } from '../../src/control/access.js';
import { createPayNamespaces } from '../../src/namespaces/index.js';
import { PayService } from '../../src/payment-service.js';
import { PspModeService } from '../../src/psp-mode.js';
import { CardSandboxAdapter } from '../../src/rails/card-sandbox.js';
import { BankPayoutAbsentAdapter } from '../../src/rails/bank-payout.js';
import { RailRegistry } from '../../src/rails/registry.js';
import { readPartnerTerms } from '../../src/partner-terms.js';
import { registerPublicPayRest } from '../../src/public-rest.js';
import { teamReadFromSql } from '../../src/merchant-team-read.js';
import { createPayRouter } from '../../src/router.js';
import { createSubMerchantRouter } from '../../src/submerchant-router.js';
import { SubMerchantService } from '../../src/submerchants.js';
import { unwiredApprovalConsumer } from '../../src/action-approval-consume.js';
import { loadTreasuryLimits } from '../../src/treasury/config.js';
import { ConversionService } from '../../src/conversion/service.js';
import { unconfiguredConversionVenue } from '../../src/conversion/venue.js';
import { createConversionInventory } from '../../src/conversion/inventory.js';
import { createRegistryReader } from '../../src/registries/read-api.js';
import { buildPayGuards } from '../../src/seams/registry.js';
import { UserMoneyService } from '../../src/user-money-service.js';
import { PostgresProviderTermsStore } from '../../src/provider-terms/store.js';
import { seedControl, type ControlSeed } from './control-seed.js';

const TEST_RETRY_SCHEDULE = [60, 300, 1_800, 7_200, 43_200, 86_400, 86_400] as const;

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');

export const EDGE_SECRET = 'dev-only-w14-isolation-edge-secret-0123456789abcdef';
const WEBHOOK_SECRET_KEY = Buffer.alloc(32, 7);
const RAIL_SECRET = 'dev-only-w14-isolation-rail-secret-0123456789abcdef';
export const EVM_DESTINATION = '0x000000000000000000000000000000000000dEaD';

export const MERCHANT_SESSION_SCOPES = [...SESSION_SCOPES, 'pay:read', 'pay:write', 'pay:refund', 'pay:payout', 'pay:onboard'];
export const MERCHANT_KEY_SCOPES = ['pay:read', 'pay:write', 'pay:refund'];
export const ADMIN_SCOPES = ['admin:read', 'admin:write', 'admin:compliance'];

export const REGISTRY_VENUE_ID = 'binance-spot';
export const REGISTRY_NETWORK_ID = 'isolation-network';
export const PROVIDER_TERMS_ID = 'test-isolation-provider';

export type Tag = 'A' | 'B' | 'P' | 'C1' | 'G1' | 'C2' | 'Q' | 'D1';

export interface Entity {
  readonly tag: Tag;
  readonly userId: string;
  readonly merchantId: string;
  readonly paymentId: string;
  readonly paymentId2: string;
  readonly settlementId: string;
  readonly linkId: string;
  readonly endpointId: string;
  readonly spareEndpointId: string;
  readonly deliveryId: string;
  readonly disputeId: string;
  readonly customerRef: string;
  readonly exportJobId: string;
  readonly notificationId: string;
  readonly memberId: string;
  readonly inviteId: string;
  readonly approvalId: string;
  readonly refundEventId: string;
  readonly invoiceId: string;
  readonly evidenceId: string;
}

export type Entitlement = 'enabled' | 'revoked' | 'unconfigured' | 'not_operator';
export type IdentityMode = 'normal' | 'unreachable' | 'http500' | 'garbage' | 'http403';

export interface IdentityDouble {
  mode: IdentityMode;
  readonly entitlements: Map<string, Entitlement>;
  readonly calls: Array<{ userId: string }>;
  readonly fetcher: typeof fetch;
}

export interface Outbound {
  readonly url: string;
  readonly body: string;
  readonly headers: Record<string, string>;
}

export interface World {
  readonly db: TestDatabase;
  readonly sql: TestDatabase['sql'];
  readonly pay: PayService;
  readonly webhooks: MerchantWebhookService;
  readonly subMerchants: SubMerchantService;
  readonly appRouter: ReturnType<typeof composeRouter>;
  readonly rest: FastifyInstance;
  readonly identity: IdentityDouble;
  readonly founderAuthority: FounderAuthority;
  readonly metrics: MetricsRuntime;
  readonly outbound: Outbound[];
  readonly e: Record<Tag, Entity>;
  readonly founderUserId: string;
  readonly operatorNoteId: string;
  readonly control: ControlSeed;
  readonly bFinanceUserId: string;
  idsOf(tag: Tag): string[];
  stop(): Promise<void>;
}

export function principal(userId: string, over: Partial<Principal> = {}): Principal {
  return {
    userId,
    sub: userId,
    sid: randomUUID(),
    scopes: MERCHANT_SESSION_SCOPES,
    mfa: true,
    tier: 'full',
    expiresAt: new Date(Date.now() + 10 * 60_000),
    ...over,
  } as Principal;
}

export const sessionOf = (userId: string, over: Partial<Principal> = {}): Principal => principal(userId, over);

export const keyOf = (userId: string, over: Partial<Principal> = {}): Principal =>
  principal(userId, { kid: randomUUID(), key_env: 'live', mfa: false, scopes: MERCHANT_KEY_SCOPES, ...over });

export const ctxOf = (p: Principal | null, service: string | null = null): Context => ({
  principal: p,
  service,
  region: 'DE',
  requestId: randomUUID(),
  forwardedPrincipal: p ? { raw: 'test-principal', signature: 'test-signature', region: 'DE' } : undefined,
});

export function signedHeaders(p: Principal): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

function createIdentityDouble(): IdentityDouble {
  const entitlements = new Map<string, Entitlement>();
  const calls: Array<{ userId: string }> = [];
  const state = { mode: 'normal' as IdentityMode };
  const fetcher = (async (_url: unknown, init?: { body?: unknown }) => {
    const { userId } = JSON.parse(String(init?.body ?? '{}')) as { userId: string };
    calls.push({ userId });
    if (state.mode === 'unreachable') throw new TypeError('fetch failed');
    if (state.mode === 'http500') return new Response('boom', { status: 500 });
    if (state.mode === 'http403') return new Response('{}', { status: 403 });
    if (state.mode === 'garbage') return new Response('{"result":{"data":{"status":"enabled"}}}', { status: 200 });
    const status = entitlements.get(userId.toLowerCase()) ?? 'not_operator';
    const data =
      status === 'enabled' || status === 'revoked'
        ? { status, userId, version: '1', changedAt: '2026-10-10T00:00:00Z' }
        : { status, userId };
    return new Response(JSON.stringify({ result: { data } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return {
    get mode() {
      return state.mode;
    },
    set mode(m: IdentityMode) {
      state.mode = m;
    },
    entitlements,
    calls,
    fetcher,
  };
}

function composeRouter(parts: {
  pay: PayService;
  rails: RailRegistry;
  userMoney: UserMoneyService;
  subMerchants: SubMerchantService;
  destinations: MerchantPayoutDestinationStore;
  sql: TestDatabase['sql'];
  founderAuthority: FounderAuthority;
  metrics: MetricsRuntime;
  conversion: ConversionService;
  ledger: MemoryLedger;
}) {
  const actionApprovals = unwiredApprovalConsumer();
  const kybService = new KybService(parts.sql);
  const kybEntityTypes = new KybEntityTypeService(parts.sql);
  return mergeRouters(
    createPayRouter(
      parts.pay,
      parts.rails,
      parts.userMoney,
      parts.subMerchants,
      parts.destinations,
      actionApprovals,
      teamReadFromSql(parts.sql),
      undefined,
      parts.sql,
    ),
    createMerchantStateRouter(new MerchantStateService(parts.sql), new MerchantAccountControls(parts.sql, parts.founderAuthority)),
    createKybPspRouter(
      kybService,
      new PspModeService(parts.sql),
      actionApprovals,
      parts.pay,
      kybEntityTypes,
      new KybApplicationService(parts.sql, kybService, kybEntityTypes),
    ),
    createSubMerchantRouter(parts.subMerchants, parts.pay, parts.sql),
    createPayNamespaces({
      founderAuthority: parts.founderAuthority,
      metrics: parts.metrics,
      registries: { sql: parts.sql, approvals: actionApprovals },
      sql: parts.sql,
      partnerTerms: (merchantId) => readPartnerTerms(parts.rails.list(), merchantId),
      webhooksAllowLocalHttp: true,
      webhookRetry: { maxPerWindow: 100, windowMs: 60_000 },
      webhookSettings: { endpointCap: 50, overlapMaxSeconds: 3600, resendWindowSeconds: 86_400, retryScheduleSeconds: [60] },
      webhookSecretKey: WEBHOOK_SECRET_KEY,
      invoiceLinks: parts.pay,
      payHalts: {
        store: new PayHaltStore(parts.sql, loadHaltAutoTripConfig({})),
        merchants: parts.pay,
        team: teamReadFromSql(parts.sql),
      },
      treasury: { sql: parts.sql, limits: loadTreasuryLimits({}), inventory: createConversionInventory(parts.sql, parts.ledger) },
      control: new ControlService(parts.sql, teamAccessPorts(parts.sql)),
      conversion: parts.conversion,
      pay: parts.pay,
    }),
  );
}

export async function createWorld(): Promise<World> {
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is unset; the isolation suites need a real Postgres (no skip-green)');
  const migrations = readdirSync(drizzleDir)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort()
    .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));
  const db = await createTestDatabase({ service: 'pay', url, migrations });
  const sql = db.sql;

  const ledger = new MemoryLedger();
  const rails = new RailRegistry([new CardSandboxAdapter({ secret: RAIL_SECRET, toleranceSeconds: 300 }), new BankPayoutAbsentAdapter()]);
  const destinations = new MerchantPayoutDestinationStore(sql);
  const pay = new PayService(sql, payLedgerOver(ledger), rails, {
    checkoutRiskBand: 'low',
    payoutDestinations: destinations,
    linkDefaultTtlDays: 30,
    linkMaxTtlDays: 365,
    checkoutSessionTtlSeconds: 900,
    maxOpenSessionsPerLink: 25,
  });
  const subMerchants = new SubMerchantService(sql);
  const userMoney = new UserMoneyService(sql, payLedgerOver(ledger), rails, { operatorCreditRails: [], valueMovement: 'allow-sandbox' });

  const outbound: Outbound[] = [];
  const webhooks = new MerchantWebhookService(new PostgresMerchantWebhookStore(sql, WEBHOOK_SECRET_KEY), {
    retryScheduleSeconds: TEST_RETRY_SCHEDULE,
    allowLocalHttp: true,
    transport: async (req) => {
      outbound.push({ url: String(req.url), body: req.body, headers: { ...req.headers } });
      return { status: 200 } as never;
    },
  });

  const identity = createIdentityDouble();
  const founderAuthority = createFounderAuthority({
    identityUrl: 'https://identity.invalid',
    serviceSecret: 's'.repeat(32),
    s2s: undefined,
    fetcher: identity.fetcher,
  });
  const metrics = createMetricsRuntime({ sql, pay, trees: subMerchants, rails }, { settlementAssets: ['USDT'] });
  const conversion = new ConversionService({
    sql,
    ledger: payLedgerOver(ledger),
    guards: buildPayGuards({ sql, ledger }),
    venue: unconfiguredConversionVenue(),
    registries: createRegistryReader(sql),
    slippageBps: null,
    placingMaxAgeMs: null,
  });
  const appRouter = composeRouter({
    pay,
    rails,
    userMoney,
    subMerchants,
    destinations,
    sql,
    founderAuthority,
    metrics,
    conversion,
    ledger,
  });

  const rest = Fastify();
  await registerPublicPayRest(rest, {
    edgeSecret: EDGE_SECRET,
    serviceName: 'svc-pay',
    pay,
    webhooks,
    trees: subMerchants,
    teamReads: teamReadFromSql(sql),
  });
  await rest.ready();

  const fee = { feeBps: 250 };
  const settleAt = { from: new Date(Date.now() - 24 * 3600_000), to: new Date(Date.now() + 24 * 3600_000) };
  const entities = {} as Record<Tag, Entity>;

  async function seed(tag: Tag, merchantId: string, userId: string): Promise<void> {
    const customerRef = `cust-${tag}-${randomUUID().slice(0, 8)}`;
    const mk = async (ref?: string) =>
      pay.createPayment({
        merchantId,
        amount: parseAmount('100'),
        assetId: 'USDT',
        method: 'card',
        railAdapter: 'card-sandbox',
        instrument: { kind: 'card', token: 'tok_ok' },
        metadata: { tag },
        ...(ref ? { customerRef: ref } : {}),
      });
    const first = await mk(customerRef);
    await pay.authorize(first.id);
    const captured = await pay.capture(first.id);
    const second = await mk();
    const settlement = await pay.settleWindow({ merchantId, window: `w14-${tag}`, assetId: 'USDT', ...settleAt });
    const link = await pay.createPaymentLink({ merchantId, label: `link-${tag}` });
    const endpoint = await webhooks.registerEndpoint(merchantId, `http://localhost:9/hook-${tag}`);
    const spare = await webhooks.registerEndpoint(merchantId, `http://localhost:9/hook-${tag}-spare`);
    await webhooks.enqueue({ type: 'payment.captured', payment: captured });
    const deliveryRows = await sql<Array<{ id: string }>>`
      SELECT id FROM pay.merchant_webhook_deliveries
       WHERE merchant_id = ${merchantId} AND endpoint_id = ${endpoint.id}
       ORDER BY created_at DESC LIMIT 1`;
    await sql`
      UPDATE pay.merchant_webhook_deliveries SET status = 'failed', attempts = 1
       WHERE id = ${deliveryRows[0]!.id}`;
    await sql`DELETE FROM pay.merchant_webhook_deliveries WHERE endpoint_id = ${spare.id}`;

    const disputeId = `dp-${tag}-${randomUUID()}`;
    defaultDisputeCaseStore.open({ disputeId, paymentId: first.id, merchantId, amount: '100', assetId: 'USDT', reasonCode: '4853' });
    const evidenceBytes = Buffer.from('%PDF');
    const evidenceSha = createHash('sha256').update(evidenceBytes).digest('hex');
    const evidenceRows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.merchant_dispute_evidence (merchant_id, dispute_id, kind, file_name, content_type, size_bytes, sha256, added_by)
      VALUES (${merchantId}, ${disputeId}, 'receipt', 'receipt.pdf', 'application/pdf', ${evidenceBytes.length}, ${evidenceSha}, ${userId})
      RETURNING id`;
    const evidenceId = evidenceRows[0]!.id;
    await sql`
      INSERT INTO pay.merchant_dispute_evidence_content (evidence_id, merchant_id, content)
      VALUES (${evidenceId}, ${merchantId}, ${evidenceBytes})`;
    const invoiceRows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.merchant_invoices (merchant_id, status, asset_id, amount, customer_ref, description, created_by)
      VALUES (${merchantId}, 'draft', 'USDT', 99, ${customerRef}, 'isolation invoice', ${userId})
      RETURNING id`;
    const exportRows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.merchant_export_jobs (merchant_id, request_id, requested_by, kind, status, file_name, content_type, content, size_bytes, row_count, sha256, as_of)
      VALUES (${merchantId}, ${randomUUID()}, ${userId}, 'payments', 'ready', ${`payments-${tag}.csv`}, 'text/csv; charset=utf-8', 'id\n', 3, 0, '984a644ec3b56d32b0404777e1eb73390c4b0742a6a0e183f07861056b6746de', now())
      RETURNING id`;
    const notificationId = await recordMerchantNotification(sql, { merchantId, kind: 'export_ready', title: `isolation ${tag}` });
    const memberRows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by)
      VALUES (${merchantId}, ${randomUUID()}, 'viewer', 'invited', ${userId}) RETURNING id`;
    const inviteRows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by)
      VALUES (${merchantId}, ${userId}, 'viewer', 'invited', ${userId}) RETURNING id`;
    const refundRows = await sql<Array<{ id: string }>>`
      INSERT INTO pay.payment_events (payment_id, event, payload)
      VALUES (
        ${first.id},
        'refund.posted',
        ${sql.json({ refundId: `iso-${tag}`, amount: '1', source: 'clearing' })}
      )
      RETURNING id`;
    entities[tag] = {
      tag,
      userId,
      merchantId,
      paymentId: first.id,
      paymentId2: second.id,
      settlementId: settlement.id,
      linkId: link.id,
      endpointId: endpoint.id,
      spareEndpointId: spare.id,
      deliveryId: deliveryRows[0]!.id,
      disputeId,
      customerRef,
      exportJobId: exportRows[0]!.id,
      notificationId: notificationId!,
      memberId: memberRows[0]!.id,
      inviteId: inviteRows[0]!.id,
      approvalId: '',
      refundEventId: refundRows[0]!.id,
      invoiceId: invoiceRows[0]!.id,
      evidenceId,
    };
  }

  for (const tag of ['A', 'B'] as const) {
    const userId = randomUUID();
    const m = await pay.createMerchant({ userId, pricing: fee });
    await seed(tag, m.id, userId);
  }

  const root = async (tag: 'P' | 'Q') => {
    const userId = randomUUID();
    const m = await pay.createMerchant({ userId, mode: 'payfac', pricing: fee });
    await seed(tag, m.id, userId);
    return entities[tag];
  };
  const child = async (tag: Tag, parent: Entity, actor: Entity) => {
    const userId = randomUUID();
    const m = await subMerchants.createSubMerchant({
      actorMerchantId: actor.merchantId,
      parentMerchantId: parent.merchantId,
      userId,
      pricing: fee,
      actorId: actor.userId,
      actorScope: 'pay:write',
    });
    await sql`UPDATE pay.merchants SET status = 'active' WHERE id = ${m.id}`;
    await seed(tag, m.id, userId);
    return entities[tag];
  };
  const P = await root('P');
  const C1 = await child('C1', P, P);
  await child('G1', C1, P);
  await child('C2', P, P);
  const Q = await root('Q');
  await child('D1', Q, Q);

  const all = Object.values(entities);
  const control = await seedControl(sql, all, (userId) => principal(userId), {
    railId: 'crypto-native',
    kind: 'crypto',
    ref: EVM_DESTINATION,
  });
  for (const x of all) (entities[x.tag] as { approvalId: string }).approvalId = control.approvalIds[x.tag]!;

  const bFinanceUserId = randomUUID();
  await sql`
    INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at)
    VALUES (${entities.B.merchantId}, ${bFinanceUserId}, 'finance', 'active', ${entities.B.userId}, now())`;

  await sql`
    INSERT INTO pay.network_registry (network_id, display_name, asset_codes, updated_by)
    VALUES (${REGISTRY_NETWORK_ID}, 'Isolation network', '["USDT"]'::jsonb, 'fixture')`;

  await new PostgresProviderTermsStore(sql).save({
    terms: {
      providerId: PROVIDER_TERMS_ID,
      fees: [{ assetCode: 'USD', decimals: 2, percent: '2.9', fixed: '0.3' }],
      rounding: 'half_up',
      reserve: { kind: 'none' },
    },
    expectedVersion: null,
    actorId: 'fixture',
    reason: 'TEST isolation provider',
  });

  const operatorNote = await sql<Array<{ id: string }>>`
    INSERT INTO pay.operator_merchant_notes (merchant_id, body, author_id)
    VALUES (${entities.A.merchantId}, 'isolation drill: operator-only note', 'fixture') RETURNING id`;

  const founderUserId = randomUUID();
  identity.entitlements.set(founderUserId, 'enabled');
  outbound.length = 0;

  return {
    db,
    sql,
    pay,
    webhooks,
    subMerchants,
    appRouter,
    rest,
    identity,
    founderAuthority,
    metrics,
    outbound,
    e: entities,
    founderUserId,
    bFinanceUserId,
    operatorNoteId: operatorNote[0]!.id,
    control,
    idsOf(tag) {
      const x = entities[tag];
      return [
        x.merchantId,
        x.paymentId,
        x.paymentId2,
        x.settlementId,
        x.linkId,
        x.endpointId,
        x.spareEndpointId,
        x.deliveryId,
        x.disputeId,
        x.exportJobId,
        x.notificationId,
        x.memberId,
        x.inviteId,
        x.approvalId,
        x.refundEventId,
        x.invoiceId,
        x.evidenceId,
      ];
    },
    async stop() {
      await rest.close();
      await db.drop();
    },
  };
}

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const HEX = /0x[0-9a-f]{8,}/gi;
export const normalise = (s: string): string => s.replace(UUID, '<id>').replace(HEX, '<hex>');

export type Outcome =
  { kind: 'ok'; value: unknown } | { kind: 'error'; code: string; message: string; causeCode: string | undefined; httpStatus?: number };

export type Callable = (input?: unknown) => Promise<unknown>;

export function procedureAt(caller: unknown, path: string): Callable {
  return path.split('.').reduce((node, key) => (node as Record<string, unknown>)[key], caller) as Callable;
}

export async function callTrpc(w: World, ctx: Context, path: string, input?: unknown): Promise<Outcome> {
  const caller = w.appRouter.createCaller(ctx);
  try {
    return { kind: 'ok', value: await procedureAt(caller, path)(input) };
  } catch (e) {
    const err = e as { code?: string; message?: string; cause?: { code?: string } };
    return {
      kind: 'error',
      code: String(err.code ?? 'UNKNOWN'),
      message: normalise(String(err.message ?? '')),
      causeCode: err.cause?.code,
    };
  }
}

export function shapeOf(o: Outcome): unknown {
  return o.kind === 'ok' ? { kind: 'ok' } : { code: o.code, message: o.message, causeCode: o.causeCode, httpStatus: o.httpStatus };
}

export interface RestCall {
  method: 'GET' | 'POST' | 'DELETE';
  url: string;
  body?: unknown;
}

export async function callRest(w: World, p: Principal | null, req: RestCall): Promise<Outcome & { status: number; json: unknown }> {
  const res = await w.rest.inject({
    method: req.method,
    url: req.url,
    headers: {
      ...(p ? signedHeaders(p) : {}),
      ...(req.method === 'POST' ? { 'idempotency-key': `w14-${randomUUID()}`, 'content-type': 'application/json' } : {}),
    },
    ...(req.body === undefined ? {} : { payload: JSON.stringify(req.body) }),
  });
  const json = res.body ? (JSON.parse(res.body) as unknown) : null;
  if (res.statusCode < 400) return { kind: 'ok', value: json, status: res.statusCode, json };
  const err = (json as { error?: { code?: string; message?: string } } | null)?.error ?? {};
  return {
    kind: 'error',
    code: String(err.code ?? 'UNKNOWN'),
    message: normalise(String(err.message ?? '')),
    causeCode: undefined,
    httpStatus: res.statusCode,
    status: res.statusCode,
    json,
  };
}

export const ghostId = (): string => randomUUID();

export async function medianMs(n: number, run: () => Promise<unknown>): Promise<number> {
  const times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    await run();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return times[Math.floor(times.length / 2)]!;
}

export async function snapshotMerchant(w: World, merchantId: string): Promise<string> {
  const q = async (table: string, col: string) =>
    (await w.sql.unsafe(`SELECT to_jsonb(t) AS r FROM pay.${table} t WHERE ${col} = '${merchantId}' ORDER BY 1::text`)).map((x) => x.r);
  return JSON.stringify({
    merchants: await q('merchants', 'id'),
    payments: await q('payments', 'merchant_id'),
    links: await q('payment_links', 'merchant_id'),
    settlements: await q('settlements', 'merchant_id'),
    destinations: await q('merchant_payout_destinations', 'merchant_id'),
    endpoints: await q('merchant_webhook_endpoints', 'merchant_id'),
    deliveries: await q('merchant_webhook_deliveries', 'merchant_id'),
    permissions: await q('merchant_permission_events', 'subject_merchant_id'),
    team: await q('merchant_team_members', 'merchant_id'),
    teamEvents: await q('merchant_team_events', 'merchant_id'),
    notifications: await q('merchant_notifications', 'merchant_id'),
    exportJobs: await q('merchant_export_jobs', 'merchant_id'),
    disputeEvidence: await q('merchant_dispute_evidence', 'merchant_id'),
    disputeEvidenceContent: await q('merchant_dispute_evidence_content', 'merchant_id'),
    disputeDeadlines: await q('dispute_response_deadlines', 'merchant_id'),
    disputeResponses: await q('merchant_dispute_responses', 'merchant_id'),
    invoices: await q('merchant_invoices', 'merchant_id'),
    invoiceActions: await q('merchant_invoice_actions', 'merchant_id'),
    disputeCasesPg: await q('dispute_cases', 'merchant_id'),
    controlProfile: await q('control_merchant_profiles', 'merchant_id'),
    controlApprovals: await q('control_payout_approvals', 'merchant_id'),
    controlAudit: await q('control_audit', 'merchant_id'),
    limitRequests: await q('control_limit_requests', 'merchant_id'),
    disputeCases: defaultDisputeCaseStore.listForMerchant(merchantId),
  });
}
