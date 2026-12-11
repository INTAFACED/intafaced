import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import { testPostgres } from '@intafaced/db/test-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, formatAmount, parseAmount as amt, recipes, userAvailable } from '@intafaced/ledger-client';
import { DEFAULT_BUYBACK_PARAMS } from './economics/buyback.js';
import { DEFAULT_EMISSION_PARAMS } from './economics/emission.js';
import { registerInternalEmissions } from './internal-emissions.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { createTokenRouter } from './router.js';
import { TokenService } from './token-service.js';
import { tokenLedgerOver } from './ledger-client.js';

const SECRET = 'token-promise-falsify-public-doors-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
const OPERATOR = '33333333-3333-4333-8333-333333333333';
const CONFIRM = '44444444-4444-4444-8444-444444444444';
const INTERNAL_SECRET = 'token-promise-falsify-internal-emissions-secret';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const edgeContext = createEdgeContext({
  secret: SECRET,
  serviceName: 'svc-token',
  internalSecret: INTERNAL_SECRET,
});

const H8A_IMAGE = 'postgres:16-alpine';

async function openH8aAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    return { url: envUrl, stop: async () => undefined };
  }

  try {
    const container = await testPostgres(H8A_IMAGE)
      .withDatabase('intafaced_h8a_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    return {
      url: container.getConnectionUri(),
      stop: async () => {
        await container.stop();
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `H8a: svc-token promise-falsify public doors is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}


describe('D26-P2-01g public doors PG-hard', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let sql: TestDatabase['sql'];
  let ledger: MemoryLedger;
  let bus: MemoryEventBus;
  let token: TokenService;

  const options = {
    assetId: 'IFC',
    emission: DEFAULT_EMISSION_PARAMS,
    buyback: DEFAULT_BUYBACK_PARAMS,
    loadParamsFromDb: false,
    feeScheduleTtlMs: 0,
  };

  function principal(overrides: Partial<Principal> = {}): Principal {
    return {
      sub: USER,
      userId: USER,
      sid: '22222222-2222-4222-8222-222222222222',
      scopes: ['token:read', 'token:stake'],
      tier: 'full',
      mfa: true,
      expiresAt: new Date(Date.now() + 60_000),
      ...overrides,
    } as Principal;
  }

  function caller(p: Principal = principal()) {
    const raw = encodePrincipal(p);
    return createTokenRouter(token, { emissionsEnabled: true, approvals: stubApprovalConsumer(CONFIRM) }).createCaller(
      edgeContext({
        headers: {
          'x-intafaced-principal': raw,
          'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
          'x-intafaced-region': 'DE',
        },
        id: `req-${randomUUID()}`,
      }),
    );
  }

  type WireBody = {
    result?: { data?: { json?: unknown } | unknown };
    error?: {
      message?: string;
      data?: { code?: string; httpStatus?: number; cause?: { code?: string } };
    };
  };

  function signedHeaders(p: Principal = principal()): Record<string, string> {
    const raw = encodePrincipal(p);
    return {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
      'content-type': 'application/json',
    };
  }

  function adminHeaders(): Record<string, string> {
    return signedHeaders(
      principal({
        sub: OPERATOR,
        userId: OPERATOR,
        scopes: ['admin:treasury', 'token:read'],
        mfa: true,
      }),
    );
  }

  function jobHeaders(body: Record<string, unknown> = {}): Record<string, string> {
    const payload = JSON.stringify(body);
    return {
      'content-type': 'application/json',
      ...serviceAuthHeadersForBody('svc-token', INTERNAL_SECRET, payload),
    };
  }

  async function mountDoors(emissionsEnabled = true): Promise<FastifyInstance> {
    const tokenRouter = createTokenRouter(token, { emissionsEnabled, approvals: stubApprovalConsumer(CONFIRM) });
    const app = Fastify({ logger: false });
    registerInternalEmissions(app, {
      internalSecret: INTERNAL_SECRET,
      emissionsEnabled,
      mintNextEpoch: () => token.mintNextEpoch(),
    });
    await app.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: {
        router: tokenRouter,
        createContext: ({ req }) => edgeContext(req),
      } satisfies FastifyTRPCPluginOptions<typeof tokenRouter>['trpcOptions'],
    });
    await app.ready();
    return app;
  }

  async function trpcMutate(
    app: FastifyInstance,
    path: string,
    input: Record<string, unknown>,
    headers: Record<string, string>,
  ): Promise<{ statusCode: number; body: WireBody }> {
    const payload = JSON.stringify(input);
    const res = await app.inject({
      method: 'POST',
      url: `/trpc/${path}`,
      headers: { 'content-type': 'application/json', ...headers },
      payload,
    });
    return { statusCode: res.statusCode, body: res.json() as WireBody };
  }

  function wireJson(body: WireBody): unknown {
    const data = body.result?.data;
    if (data && typeof data === 'object' && data !== null && 'json' in data) {
      return (data as { json: unknown }).json;
    }
    return data;
  }

  function uniqueWindow(tag: string): { from: string; to: string } {
    let h = 0;
    for (let i = 0; i < tag.length; i += 1) h = (h * 33 + tag.charCodeAt(i)) >>> 0;
    const day = (h % 300) + 1;
    const from = new Date(Date.UTC(2030, 0, 1, 0, 0, 0) + day * 86_400_000);
    const to = new Date(from.getTime() + 7 * 86_400_000);
    return { from: from.toISOString(), to: to.toISOString() };
  }

  function adminCaller(emissionsEnabled = true) {
    const raw = encodePrincipal(
      principal({
        sub: OPERATOR,
        userId: OPERATOR,
        scopes: ['admin:treasury', 'token:read'],
        mfa: true,
      }),
    );
    return createTokenRouter(token, { emissionsEnabled, approvals: stubApprovalConsumer(CONFIRM) }).createCaller(
      edgeContext({
        headers: {
          'x-intafaced-principal': raw,
          'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
          'x-intafaced-region': 'DE',
        },
        id: `req-admin-${randomUUID()}`,
      }),
    );
  }

  function jobCaller(emissionsEnabled = true) {
    const raw = encodePrincipal(
      principal({
        sub: OPERATOR,
        userId: OPERATOR,
        scopes: ['admin:treasury', 'token:read'],
        mfa: true,
      }),
    );
    return createTokenRouter(token, { emissionsEnabled, approvals: stubApprovalConsumer(CONFIRM) }).createCaller({
      ...edgeContext({
        headers: {
          'x-intafaced-principal': raw,
          'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
          'x-intafaced-region': 'DE',
        },
        id: `req-job-${randomUUID()}`,
      }),
      service: 'svc-token',
    });
  }

  async function fund(userId: string, amount: string) {
    await ledger.post(
      recipes.deposit({
        userId,
        assetId: 'IFC',
        amount: amt(amount),
        rail: 'test',
        railRef: `${userId}:${amount}:${randomUUID()}`,
      }),
    );
  }

  async function accrueFees(module: string, amount: string) {
    const payer = '99999999-9999-4999-8999-999999999999';
    await fund(payer, amount);
    await ledger.post(
      recipes.feeCharge({
        chargeId: `${module}:${randomUUID()}`,
        userId: payer,
        module,
        mode: 'asset',
        assetId: 'IFC',
        amount: amt(amount),
      }),
    );
  }

  async function fundRewards(amount: string, windowId: string) {
    await accrueFees('trade', amount);
    await token.distributeRevenue({ windowId, sources: [{ module: 'trade', amount: amt(amount) }] });
  }

  async function seedBuybackRun(input: { runId: string; window: { from: Date; to: Date }; status?: 'pending' | 'settled' }) {
    await sql`
      INSERT INTO token.buyback_runs (
        id, revenue_window_from, revenue_window_to, revenue_total,
        tokens_bought, tokens_burned, tokens_to_rewards, status, executed_at, created_at, last_post_at
      ) VALUES (
        ${input.runId}, ${input.window.from}, ${input.window.to}, ${sql.json({ IFC: '1000' } as never)},
        1000::numeric, 600::numeric, 400::numeric,
        ${input.status ?? 'settled'}, now(), now() - interval '1 hour', now() - interval '1 hour'
      )
    `;
  }

  const balanceOf = async (userId: string) => formatAmount((await ledger.balance(userAvailable(userId, 'IFC'))).amount);
  const stakedOf = async (userId: string) => {
    const all = await ledger.balances('user', userId);
    const total = all.filter((b) => b.account.kind === 'stake' && b.account.assetId === 'IFC').reduce((acc, b) => acc + b.amount, 0n);
    return formatAmount(total);
  };

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'token', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  beforeEach(async () => {
    await sql`
      TRUNCATE token.governance_votes, token.proposals, token.stakes, token.buyback_runs,
               token.emission_epochs, token.yield_payouts, token.yield_windows
      RESTART IDENTITY CASCADE
    `;
    ledger = new MemoryLedger();
    bus = new MemoryEventBus('svc-token');
    token = new TokenService(sql, tokenLedgerOver(ledger), bus, options);
  });

  describe('D26-P2-01g public doors — stake refuse invent funding', () => {
    it('stake refuses over available — invents no active row and leaves principal untouched', async () => {
      await fund(USER, '100');
      const api = caller();

      await expect(api.stake({ amount: '101', tier: 'flex', stakeId: randomUUID() })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });

      const rows = await sql`SELECT id, status FROM token.stakes`;
      expect(rows).toHaveLength(0);
      expect(await balanceOf(USER)).toBe('100');
      expect(await stakedOf(USER)).toBe('0');
      expect(await token.stakeOf(USER)).toBe(0n);
    });

    it('stake refuses a non-positive amount at the door before the service runs', async () => {
      await fund(USER, '100');
      const stake = vi.spyOn(token, 'stake');

      await expect(caller().stake({ amount: '0', tier: 'flex', stakeId: randomUUID() })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
      expect(stake).not.toHaveBeenCalled();
      expect(await balanceOf(USER)).toBe('100');
    });
  });





});
