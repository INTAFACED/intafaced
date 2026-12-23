import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi, afterEach } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { parseAmount as amt } from '@intafaced/ledger-client';
import { installP2pS2sRawBody, p2pInternalServiceOf } from './s2s-auth.js';
import { InstrumentService } from './instrument-service.js';
import { P2pError, P2pService } from './p2p-service.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { createP2pRouter } from './router.js';
import {
  mayGrantProgrammePrivileges,
  mayRestoreProgrammePrivileges,
  programmeVouch,
  reputationOnPublicDoor,
} from './merchant-programme.js';
import { snapshotOf, type ReputationCounters } from './reputation.js';
import { confirmedReleaseStepUp, confirmedTakeStepUp, metTakeGate } from './take-gate-fixture.js';
import { CONTRACT_TAKE, testDeals } from './testing/contract-deals.js';

beforeEach(() => {
  vi.stubEnv('INTAFACED_SANCTIONS_REGIONS', 'none');
  vi.stubEnv('INTAFACED_SANCTIONS_LIST_SOURCE', 'test-fixture:p2p-public-doors');
  vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'false');
});
afterEach(() => vi.unstubAllEnvs());

const EDGE_SECRET = 'p2p-promise-falsify-public-doors-edge-secret-32';
const INTERNAL_SECRET = 'p2p-promise-falsify-public-doors-internal-secret';
const SELLER = '11111111-1111-4111-8111-111111111111';
const BUYER = '22222222-2222-4222-8222-222222222222';
const MODERATOR = '44444444-4444-4444-8444-444444444444';
const TRADE = '55555555-5555-4555-8555-555555555555';
const OFFER = '66666666-6666-4666-8666-666666666666';
const ASSET = 'USDT';
const METHOD = 'sepa';
const edgeContext = createEdgeContext({ secret: EDGE_SECRET, serviceName: 'svc-p2p' });

describe('svc-p2p promise-falsify-public-doors PG-hard (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

type WireBody = {
  result?: { data?: unknown };
  error?: { message?: string; data?: { code?: string; httpStatus?: number } };
};

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    sub: SELLER,
    userId: SELLER,
    sid: '77777777-7777-4777-8777-777777777777',
    scopes: ['p2p:read', 'p2p:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
    ...overrides,
  } as Principal;
}

function signedHeaders(p: Principal = principal()): Record<string, string> {
  const raw = encodePrincipal(p);
  return {
    'x-intafaced-principal': raw,
    'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
    'content-type': 'application/json',
  };
}

function stubInstruments() {
  const refuse = async () => {
    throw new Error('promise-falsify stub: instrument path must not run for this case');
  };
  return {
    listMethodSchemas: refuse,
    listInstruments: refuse,
    revealOwn: refuse,
    revealForTrade: refuse,
    accessLogFor: refuse,
    createInstrument: refuse,
    updateInstrument: refuse,
    removeInstrument: refuse,
    registerMethodSchema: refuse,
    setMethodEnabled: refuse,
  } as unknown as InstrumentService;
}

function stubP2p(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    listOffers: async () => [],
    listOfferBoard: async () => ({ offers: [], nextCursor: null }),
    releasedTradeCounts: async () => new Map<string, number>(),
    tradesInWindow: async () => 0,
    ...overrides,
  } as unknown as P2pService;
}

async function mountStub(
  opts: {
    p2p?: P2pService;
    moderatorUserIds?: readonly string[];
    offerLimits?: { standardMaxAmount: bigint | null; merchantMaxAmount: bigint | null };
    merchants?: {
      get: (userId: string) => Promise<{ status: string } | null>;
      transition?: (input: {
        userId: string;
        to: string;
        by: string;
        reason: string;
        actorId: string;
        actorScope: string;
      }) => Promise<unknown>;
    };
  } = {},
): Promise<FastifyInstance> {
  const router = createP2pRouter(
    opts.p2p ?? stubP2p(),
    stubInstruments(),
    undefined,
    {
      moderatorUserIds: opts.moderatorUserIds ?? [],
      offerLimits: opts.offerLimits,
      approvals: stubApprovalConsumer('99999999-9999-4999-8999-999999999999'),
      takeGate: metTakeGate(),
      takeStepUp: confirmedTakeStepUp(),
      releaseStepUp: confirmedReleaseStepUp(),
      contractEscrow: testDeals(() => opts.p2p ?? stubP2p()).setting(ASSET),
    },
    opts.merchants as never,
  );

  const app = Fastify({ logger: false });
  installP2pS2sRawBody(app);
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: ({ req }) => edgeContext(req),
    } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
  });

  app.get<{ Params: { userId: string } }>('/internal/reputation/:userId', async (req, reply) => {
    if (p2pInternalServiceOf(req, INTERNAL_SECRET) === null) {
      return reply.code(401).send({ error: 'service credentials required', code: 'p2p.unauthenticated' });
    }
    const p2p = opts.p2p ?? stubP2p();
    const snapshot = await p2p.reputationOf(req.params.userId);
    const record = opts.merchants ? await opts.merchants.get(req.params.userId) : null;
    return reputationOnPublicDoor(snapshot, programmeVouch(record?.status as never, Boolean(opts.merchants)));
  });

  await app.ready();
  return app;
}

async function post(
  app: FastifyInstance,
  path: string,
  input: Record<string, unknown>,
  headers: Record<string, string> = signedHeaders(),
): Promise<{ statusCode: number; body: WireBody }> {
  const res = await app.inject({ method: 'POST', url: `/trpc/${path}`, headers, payload: input });
  return { statusCode: res.statusCode, body: res.json() as WireBody };
}

async function get(
  app: FastifyInstance,
  url: string,
  headers: Record<string, string> = {},
): Promise<{ statusCode: number; body: unknown }> {
  const res = await app.inject({ method: 'GET', url, headers });
  return { statusCode: res.statusCode, body: res.json() };
}

describe('D26-P2-01f refuse-closed defaults (no invent)', () => {
  it('trades.take input schema has no feeBps — wire cannot invent a zero fee', async () => {
    let takeArgs: unknown;
    const p2p = stubP2p({
      getOffer: async () => ({ asset: ASSET }),
      takeOffer: async (input: unknown) => {
        takeArgs = input;
        throw new P2pError('probe', 'p2p.offer_not_found');
      },
    });
    const app = await mountStub({ p2p });

    const { statusCode, body } = await post(
      app,
      'trades.take',
      {
        offerId: OFFER,
        tradeId: TRADE,
        amount: '100',
        method: METHOD,
        ...CONTRACT_TAKE,
        feeBps: 0,
      },
      signedHeaders(principal({ sub: BUYER, userId: BUYER })),
    );

    expect(statusCode).toBe(404);
    expect(body.error!.message).toMatch(/probe|not found/i);
    expect(takeArgs).toMatchObject({
      offerId: OFFER,
      takerId: BUYER,
      amount: amt('100'),
      tradeId: TRADE,
      method: METHOD,
      tier: 'basic',
      contract: { buyerWallet: CONTRACT_TAKE.buyerWallet },
    });
    expect(takeArgs).not.toHaveProperty('feeBps');
    await app.close();
  });

  it('disputes.resolve input allows only release|refund — no invent third outcome', async () => {
    let resolved = 0;
    const p2p = stubP2p({
      resolveDispute: async () => {
        resolved += 1;
        throw new Error('resolve must not run');
      },
    });
    const app = await mountStub({ p2p, moderatorUserIds: [MODERATOR] });

    const { statusCode } = await post(
      app,
      'disputes.resolve',
      { tradeId: TRADE, resolution: 'split' },
      signedHeaders(principal({ sub: MODERATOR, userId: MODERATOR, scopes: ['p2p:read'] })),
    );

    expect(statusCode).toBe(400);
    expect(resolved).toBe(0);
    await app.close();
  });

  it('offers.create HTTP named-refuses until OWNER KMS — createOffer never runs', async () => {
    let created = 0;
    const p2p = stubP2p({
      createOffer: async () => {
        created += 1;
        throw new Error('create must not run');
      },
    });
    const app = await mountStub({ p2p });
    const { statusCode, body } = await post(app, 'offers.create', {
      side: 'sell',
      asset: ASSET,
      fiatCurrency: 'USD',
      priceType: 'fixed',
      price: '1',
      minAmount: '10',
      maxAmount: '500',
      methods: [METHOD],
      idempotencyKey: 'kms-refuse-key',
    });
    expect(statusCode).toBe(412);
    expect(body.error!.message).toBe('p2p.instrument_kms_required');
    expect(created).toBe(0);
    await app.close();
  });
});

describe('D26-P2-01f public doors — dispute refuse invent rulings', () => {
  it('disputes.resolve refuses when moderation is unconfigured — resolveDispute never runs', async () => {
    let resolved = 0;
    const p2p = stubP2p({
      resolveDispute: async () => {
        resolved += 1;
        throw new Error('resolve must not run');
      },
    });
    const app = await mountStub({ p2p });

    const { statusCode, body } = await post(
      app,
      'disputes.resolve',
      { tradeId: TRADE, resolution: 'release' },
      signedHeaders(principal({ scopes: ['p2p:read', 'p2p:write'] })),
    );

    expect(statusCode).toBe(412);
    expect(body.error!.message).toMatch(/moderation is not configured/i);
    expect(resolved).toBe(0);
    await app.close();
  });

  it('disputes.resolve refuses a non-moderator when the queue is staffed', async () => {
    let resolved = 0;
    const p2p = stubP2p({
      resolveDispute: async () => {
        resolved += 1;
        throw new Error('resolve must not run');
      },
    });
    const app = await mountStub({ p2p, moderatorUserIds: [MODERATOR] });

    const { statusCode, body } = await post(
      app,
      'disputes.resolve',
      { tradeId: TRADE, resolution: 'refund' },
      signedHeaders(principal({ sub: BUYER, userId: BUYER, scopes: ['p2p:read', 'p2p:write'] })),
    );

    expect(statusCode).toBe(403);
    expect(body.error!.message).toMatch(/Moderator authority required|not on P2P_MODERATOR/i);
    expect(resolved).toBe(0);
    await app.close();
  });

  it('disputes.resolve refuses an allowlisted API key (kid) — D-S-08 / #1697 deepen', async () => {
    let resolved = 0;
    const p2p = stubP2p({
      resolveDispute: async () => {
        resolved += 1;
        throw new Error('resolve must not run');
      },
    });
    const merchants = {
      get: async () => ({
        userId: MODERATOR,
        status: 'approved',
        appliedCompletionRate: 1,
        appliedTradesTotal: 100,
        appliedAt: new Date('2026-01-01T00:00:00.000Z'),
        decidedAt: new Date('2026-01-02T00:00:00.000Z'),
      }),
    };
    const app = await mountStub({ p2p, moderatorUserIds: [MODERATOR], merchants: merchants as never });

    const { statusCode, body } = await post(
      app,
      'disputes.resolve',
      { tradeId: TRADE, resolution: 'release' },
      signedHeaders(
        principal({
          sub: MODERATOR,
          userId: MODERATOR,
          scopes: ['p2p:read', 'admin:compliance'],
          kid: 'merchant-key-1',
        }),
      ),
    );

    expect(statusCode).toBe(403);
    expect(body.error!.message).toMatch(/API keys cannot adjudicate/i);
    expect(resolved).toBe(0);
    await app.close();
  });
});

describe('p2p.merchants public doors — operator freeze against reputation snapshot', () => {
  const OPERATOR = '88888888-8888-4888-8888-888888888888';
  const CONFIRM = '99999999-9999-4999-8999-999999999999';
  const clean: ReputationCounters = {
    tradesTotal: 60,
    completed: 60,
    cancelled: 0,
    disputed: 0,
    disputesLost: 0,
    totalReleaseSecs: 600,
    releaseSamples: 60,
  };

  function merchantRow(status: string) {
    return {
      userId: SELLER,
      status,
      appliedCompletionRate: 1,
      appliedTradesTotal: 60,
      appliedAt: new Date('2026-01-01T00:00:00.000Z'),
      decidedAt: new Date('2026-01-02T00:00:00.000Z'),
    };
  }

  it('GET /internal/reputation refuses without service auth — freeze is not a public leak', async () => {
    const app = await mountStub({
      p2p: stubP2p({ reputationOf: async () => snapshotOf(clean) }),
      merchants: { get: async () => merchantRow('approved') },
    });
    const { statusCode, body } = await get(app, `/internal/reputation/${SELLER}`);
    expect(statusCode).toBe(401);
    expect(body).toMatchObject({ code: 'p2p.unauthenticated' });
    await app.close();
  });

  it('GET /internal/reputation shows freeze on the same snapshot badges use', async () => {
    const snap = snapshotOf(clean);
    const app = await mountStub({
      p2p: stubP2p({ reputationOf: async () => snap }),
      merchants: { get: async () => merchantRow('suspended') },
    });
    const res = await app.inject({
      method: 'GET',
      url: `/internal/reputation/${SELLER}`,
      headers: serviceAuthHeadersForBody('svc-ops', INTERNAL_SECRET, ''),
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { merchant: boolean; badges: string[] };
    expect(body.merchant).toBe(false);
    expect(body.badges).toEqual([...snap.badges]);
    expect(body.badges).toContain('spotless');
    expect(body).not.toHaveProperty('p2pLimitMultiplier');
    await app.close();
  });

  it('GET /internal/reputation 401s when the v2 digest is not the empty GET body', async () => {
    const app = await mountStub({
      p2p: stubP2p({ reputationOf: async () => snapshotOf(clean) }),
      merchants: { get: async () => merchantRow('approved') },
    });
    const res = await app.inject({
      method: 'GET',
      url: `/internal/reputation/${SELLER}`,
      headers: serviceAuthHeadersForBody('svc-ops', INTERNAL_SECRET, '{"not":"empty"}'),
    });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'p2p.unauthenticated' });
    await app.close();
  });

  it('merchants.decide freeze drops API + merchant-band privileges over the wire', async () => {
    const { parseAmount } = await import('@intafaced/ledger-client');
    let status = 'approved';
    const merchants = {
      get: async () => merchantRow(status),
      transition: async (input: { to: string }) => {
        status = input.to;
        return merchantRow(status);
      },
    };
    const app = await mountStub({
      p2p: stubP2p({ reputationOf: async () => snapshotOf(clean) }),
      offerLimits: {
        standardMaxAmount: parseAmount('1000'),
        merchantMaxAmount: parseAmount('5000'),
      },
      merchants: merchants as never,
    });

    const freeze = await post(
      app,
      'merchants.decide',
      {
        userId: SELLER,
        to: 'suspended',
        reason: 'operator freeze',
        confirmOperatorId: CONFIRM,
        approvalId: 'appr-1',
        operationId: 'op-1',
      },
      signedHeaders(principal({ sub: OPERATOR, userId: OPERATOR, scopes: ['admin:compliance'], mfa: true, tier: 'full' })),
    );
    expect(freeze.statusCode).toBe(200);
    expect(freeze.body.result?.data).toMatchObject({ status: 'suspended', confirmOperatorId: CONFIRM });

    const access = await app.inject({
      method: 'GET',
      url: '/trpc/merchants.apiAccess',
      headers: signedHeaders(principal({ kid: 'merchant-key-1', scopes: ['p2p:read'] })),
    });
    expect(access.statusCode).toBe(200);
    expect(access.json().result?.data).toMatchObject({ eligible: false, merchantStatus: 'suspended' });

    const ceiling = await app.inject({
      method: 'GET',
      url: '/trpc/merchants.myOfferCeiling',
      headers: signedHeaders(),
    });
    expect(ceiling.statusCode).toBe(200);
    expect(ceiling.json().result?.data).toMatchObject({
      band: 'standard',
      merchantStatus: 'suspended',
      maxAmount: '1000',
    });
    await app.close();
  });

  it('unfreeze refuses when live reputation would fail the apply rule', async () => {
    const broken = snapshotOf({ ...clean, disputed: 1, disputesLost: 1 });
    const restore = mayRestoreProgrammePrivileges(broken);
    expect(restore.eligible).toBe(false);
    const merchants = {
      get: async () => merchantRow('suspended'),
      transition: async () => {
        throw new P2pError(
          `Cannot grant programme privileges while live reputation fails the same rule badges use. ${restore.eligible === false ? restore.reason : ''}`,
          'p2p.merchant_ineligible',
        );
      },
    };
    const app = await mountStub({
      p2p: stubP2p({ reputationOf: async () => broken }),
      merchants: merchants as never,
    });
    const res = await post(
      app,
      'merchants.decide',
      {
        userId: SELLER,
        to: 'approved',
        reason: 'operator unfreeze',
        confirmOperatorId: CONFIRM,
        approvalId: 'appr-1',
        operationId: 'op-1',
      },
      signedHeaders(principal({ sub: OPERATOR, userId: OPERATOR, scopes: ['admin:compliance'], mfa: true, tier: 'full' })),
    );
    expect(res.statusCode).toBe(400);
    expect(res.body.error!.message).toMatch(/live reputation fails the same rule badges use/i);
    await app.close();
  });

  it('first approval refuses when live reputation would fail the apply rule', async () => {
    const broken = snapshotOf({ ...clean, disputed: 1, disputesLost: 1 });
    const grant = mayGrantProgrammePrivileges(broken);
    expect(grant.eligible).toBe(false);
    const merchants = {
      get: async () => merchantRow('applied'),
      transition: async () => {
        throw new P2pError(
          `Cannot grant programme privileges while live reputation fails the same rule badges use. ${grant.eligible === false ? grant.reason : ''}`,
          'p2p.merchant_ineligible',
        );
      },
    };
    const app = await mountStub({
      p2p: stubP2p({ reputationOf: async () => broken }),
      merchants: merchants as never,
    });
    const res = await post(
      app,
      'merchants.decide',
      {
        userId: SELLER,
        to: 'approved',
        reason: 'operator first approve',
        confirmOperatorId: CONFIRM,
        approvalId: 'appr-1',
        operationId: 'op-1',
      },
      signedHeaders(principal({ sub: OPERATOR, userId: OPERATOR, scopes: ['admin:compliance'], mfa: true, tier: 'full' })),
    );
    expect(res.statusCode).toBe(400);
    expect(res.body.error!.message).toMatch(/live reputation fails the same rule badges use/i);
    await app.close();
  });

  it('empty moderator allowlist still refuses disputes.resolve — freeze does not mint p2p:moderate', async () => {
    let resolved = 0;
    const app = await mountStub({
      p2p: stubP2p({
        resolveDispute: async () => {
          resolved += 1;
          throw new Error('resolve must not run');
        },
      }),
      merchants: { get: async () => merchantRow('approved') },
    });
    const { statusCode, body } = await post(
      app,
      'disputes.resolve',
      { tradeId: TRADE, resolution: 'release' },
      signedHeaders(principal({ scopes: ['p2p:read', 'p2p:write'] })),
    );
    expect(statusCode).toBe(412);
    expect(body.error!.message).toMatch(/moderation is not configured/i);
    expect(resolved).toBe(0);
    await app.close();
  });
});
