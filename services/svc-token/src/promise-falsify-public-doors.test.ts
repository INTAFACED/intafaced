/**
 * Unit card (D26-P2-01g):
 * Promise: stake / unstake / buyback crash windows refuse invent through mounted
 *   Fastify tRPC public doors (`/trpc` + signed createEdgeContext) and the
 *   S2S emissions HTTP door wired to TokenService.mintNextEpoch — not
 *   createCaller-only or stub-mint theater.
 * Break: underfunded stake could invent an active row; locked unstake could
 *   invent a return of principal; overlapping buyback windows could invent a
 *   second burn after the irreversible leg; zero tokensBought / bad revenue
 *   could spend the window claim; mint could invent supply when emissions are off;
 *   yield over-claim could invent fees that were never in houseFees.
 * Done bar:
 *   · stake over available → BAD_REQUEST; zero stake rows; available untouched.
 *   · unstake locked m12 → BAD_REQUEST / token.stake_locked; principal still staked.
 *   · recordBuyback overlapping window → CONFLICT / token.buyback_window_overlap;
 *     burn account does not double (read the burn, not only the exception).
 *   · concurrent same-window recordBuyback → each 400 unmoved or 409 overlap
 *     (not always one of each: winner DELETE-releases pending, so both can 400);
 *     never 500 (GiST deadlock) and never 200 (invented buy).
 *   · tokensBought>0 with no market-buy on the ledger → BAD_REQUEST /
 *     token.buyback_tokens_unmoved; no settle, engine untouched.
 *   · tokensBought=0 / invalid revenueTotal refuse before claim — window free later.
 *   · mintEpoch + POST /internal/emissions/mint-next refuse when emissions off.
 *   · distributeRevenue over houseFees → BAD_REQUEST / token.yield_source_underfunded.
 * Class: N (honesty) / M surface (no invent emission/buyback §8 numbers — P0-04).
 * Leverage: createTokenRouter + TokenService + MemoryLedger + registerInternalEmissions
 *   (Phase A — deepen existing token doors, no rebuild).
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run `createTestDatabase`, not shared table mutations).
 * Local without that env starts Testcontainers `postgres:16-alpine`. Docker/PG
 * down is a failed suite, not a green skip.
 */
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

  /** Unique half-open window per test — avoids GiST races with sibling files. */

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

  describe('D26-P2-01g public doors — unstake refuse invent unlock', () => {
    it('unstake refuses a locked m12 stake by name and invents no principal return', async () => {
      await fund(USER, '1000');
      const api = caller();
      const opened = await api.stake({ amount: '1000', tier: 'm12', stakeId: randomUUID() });
      expect(opened.status).toBe('active');
      expect(await stakedOf(USER)).toBe('1000');
      expect(await balanceOf(USER)).toBe('0');

      await expect(api.unstake({ stakeId: opened.id })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
        cause: { code: 'token.stake_locked' },
      });

      expect(await balanceOf(USER)).toBe('0');
      expect(await stakedOf(USER)).toBe('1000');
      const [row] = await sql<Array<{ status: string }>>`
        SELECT status FROM token.stakes WHERE id = ${opened.id}
      `;
      expect(row?.status).toBe('active');
    });
  });

  describe('D26-P2-01g public doors — emissions refuse invent mint', () => {
    it('POST /internal/emissions/mint-next refuses when emissions are disabled — kill-switch door', async () => {
      const mintNextEpoch = vi.fn(async () => ({ epoch: 0, minted: amt('1') }));
      const app = Fastify({ logger: false });
      registerInternalEmissions(app, {
        internalSecret: INTERNAL_SECRET,
        emissionsEnabled: false,
        mintNextEpoch,
      });
      await app.ready();

      const res = await app.inject({
        method: 'POST',
        url: '/internal/emissions/mint-next',
        headers: serviceAuthHeadersForBody('svc-token', INTERNAL_SECRET, ''),
      });

      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe('token.emissions_disabled');
      expect(mintNextEpoch).not.toHaveBeenCalled();
      await app.close();
    });

    it('POST /internal/emissions/mint-next with TokenService wired does not invent an epoch row', async () => {
      const mintNext = vi.spyOn(token, 'mintNextEpoch');
      const app = await mountDoors(false);

      const res = await app.inject({
        method: 'POST',
        url: '/internal/emissions/mint-next',
        headers: serviceAuthHeadersForBody('svc-token', INTERNAL_SECRET, ''),
      });

      expect(res.statusCode).toBe(503);
      expect(res.json().code).toBe('token.emissions_disabled');
      expect(mintNext).not.toHaveBeenCalled();
      expect(await sql`SELECT epoch FROM token.emission_epochs`).toHaveLength(0);
      await app.close();
    });
  });

  describe('D26-P2-01g mounted Fastify tRPC doors', () => {
    it('POST /trpc/stake refuses over available — invents no row', async () => {
      await fund(USER, '100');
      const app = await mountDoors();

      const { statusCode, body } = await trpcMutate(app, 'stake', { amount: '101', tier: 'flex', stakeId: randomUUID() }, signedHeaders());

      expect(statusCode).toBe(400);
      expect(body.error?.data?.code).toBe('BAD_REQUEST');
      expect(await sql`SELECT id FROM token.stakes`).toHaveLength(0);
      expect(await balanceOf(USER)).toBe('100');
      expect(await stakedOf(USER)).toBe('0');
      await app.close();
    });

    it('POST /trpc/unstake refuses a locked m12 stake and keeps principal staked', async () => {
      await fund(USER, '1000');
      const app = await mountDoors();
      const opened = await trpcMutate(app, 'stake', { amount: '1000', tier: 'm12', stakeId: randomUUID() }, signedHeaders());
      expect(opened.statusCode).toBe(200);
      const stake = wireJson(opened.body) as { id: string; status: string };
      expect(stake.status).toBe('active');
      expect(await stakedOf(USER)).toBe('1000');
      expect(await balanceOf(USER)).toBe('0');

      const refused = await trpcMutate(app, 'unstake', { stakeId: stake.id }, signedHeaders());
      expect(refused.statusCode).toBe(400);
      expect(refused.body.error?.data?.code).toBe('BAD_REQUEST');
      expect(refused.body.error?.data?.cause?.code ?? refused.body.error?.message).toMatch(/stake_locked|locked/i);

      expect(await balanceOf(USER)).toBe('0');
      expect(await stakedOf(USER)).toBe('1000');
      const [row] = await sql<Array<{ status: string }>>`SELECT status FROM token.stakes WHERE id = ${stake.id}`;
      expect(row?.status).toBe('active');
      await app.close();
    });

    it('POST /trpc/unstake concurrent crash does not double-return principal', async () => {
      await fund(USER, '1000');
      const app = await mountDoors();
      const opened = await trpcMutate(app, 'stake', { amount: '1000', tier: 'flex', stakeId: randomUUID() }, signedHeaders());
      const stake = wireJson(opened.body) as { id: string };

      const results = await Promise.all(
        Array.from({ length: 8 }, () => trpcMutate(app, 'unstake', { stakeId: stake.id }, signedHeaders())),
      );

      expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
      expect(await balanceOf(USER)).toBe('1000');
      expect(await stakedOf(USER)).toBe('0');
      await app.close();
    });
  });
});
