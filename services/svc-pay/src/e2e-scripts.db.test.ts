import { execFile } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import Fastify, { type FastifyInstance } from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { createEdgeContext, generateEdgePrincipalKeyPair } from '@intafaced/contracts';
import { MemoryLedger, type MemoryLedgerBook } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { payLedgerOver } from './ledger-client.js';
import { PayService } from './payment-service.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { RailRegistry } from './rails/registry.js';
import { createPayRouter } from './router.js';
import { UserMoneyService } from './user-money-service.js';

const execFileAsync = promisify(execFile);
const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', 'drizzle');
const cardSandboxScript = join(here, '..', 'scripts', 'card-sandbox-e2e.mjs');
const liveRailScript = join(here, '..', 'scripts', 'live-rail-e2e.mjs');
const migrations = readdirSync(drizzle)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzle, name), 'utf8'));

const EDGE_SECRET = 'svc-pay-e2e-scripts-edge-secret-32-chars';
const RAIL_SECRET = 'svc-pay-e2e-scripts-rail-secret-32-chars';

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) {
    const parsed = new URL(envUrl);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
    if (!name.endsWith('_test')) parsed.pathname = '/intafaced_test';
    return { url: parsed.toString(), stop: async () => undefined };
  }
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_e2e_scripts_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

describe('svc-pay sandbox operator e2e scripts against local fixtures', { timeout: 60_000 }, () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let app: FastifyInstance | undefined;
  let baseUrl = '';
  const edgeKeys = generateEdgePrincipalKeyPair();

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    const ledger = new MemoryLedger();
    const card = new CardSandboxAdapter({ secret: RAIL_SECRET, toleranceSeconds: 300 });
    const rails = new RailRegistry([card]);
    const pay = new PayService(db.sql, payLedgerOver(ledger as MemoryLedgerBook), rails, {
      valueMovement: 'allow-sandbox',
      custodyLayer: 'on',
    });
    const userMoney = new UserMoneyService(db.sql, payLedgerOver(ledger as MemoryLedgerBook), rails, {
      operatorCreditRails: [],
    });
    const router = createPayRouter(pay, rails, userMoney, null, undefined, undefined, null, undefined, db.sql, {
      bps: 100,
      source: 'local_test',
    });
    const edgeContext = createEdgeContext({
      secret: EDGE_SECRET,
      edgePublicKey: edgeKeys.publicKey,
      principalLimits: { maxLifetimeSeconds: 300, clockSkewSeconds: 30 },
      serviceName: 'svc-pay',
    });

    app = Fastify({ logger: false });
    app.get('/ready', async () => ({
      ready: true,
      valueMovement: 'allow-sandbox',
      railModes: { 'card-sandbox': 'sandbox' },
      sandboxRails: ['card-sandbox'],
    }));
    await app.register(fastifyTRPCPlugin, {
      prefix: '/trpc',
      trpcOptions: {
        router,
        createContext: ({ req }) => edgeContext(req),
      } satisfies FastifyTRPCPluginOptions<typeof router>['trpcOptions'],
    });
    baseUrl = await app.listen({ host: '127.0.0.1', port: 0 });
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('card-sandbox-e2e.mjs runs end-to-end with HMAC principal auth and settled payment.list paging', async () => {
    const { stdout } = await execFileAsync(process.execPath, [cardSandboxScript], {
      env: {
        ...process.env,
        PAY_URL: baseUrl,
        EDGE_PRINCIPAL_SECRET: EDGE_SECRET,
        EDGE_PRINCIPAL_PRIVATE_KEY: '',
      },
      timeout: 30_000,
    });
    expect(stdout).toContain('payment.list settled');
    expect(stdout).toContain('CARD_SANDBOX_E2E_ALL_GREEN');
  });

  it('card-sandbox-e2e.mjs runs end-to-end with Ed25519 principal auth', async () => {
    const { stdout } = await execFileAsync(process.execPath, [cardSandboxScript], {
      env: {
        ...process.env,
        PAY_URL: baseUrl,
        EDGE_PRINCIPAL_SECRET: '',
        EDGE_PRINCIPAL_PRIVATE_KEY: edgeKeys.privateKey,
        EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '300',
      },
      timeout: 30_000,
    });
    expect(stdout).toContain('payment.list settled');
    expect(stdout).toContain('CARD_SANDBOX_E2E_ALL_GREEN');
  });

  it('live-rail-e2e.mjs builds current pay:onboard create, destination-free payout, and Ed25519/HMAC auth headers', async () => {
    const liveScript = (await import(pathToFileURL(liveRailScript).href)) as {
      signedHeaders: (scopes: string[], opts?: Record<string, unknown>) => Record<string, string>;
      merchantCreateRequest: () => {
        procedure: string;
        input: Record<string, unknown>;
        scopes: string[];
        opts: { mfa: boolean };
      };
      settlementPayoutRequest: (settlementId: string) => {
        procedure: string;
        input: Record<string, unknown>;
        scopes: string[];
        opts: { mfa: boolean };
      };
    };

    const createReq = liveScript.merchantCreateRequest();
    expect(createReq.procedure).toBe('merchant.create');
    expect(createReq.scopes).toEqual(['pay:onboard']);
    expect(createReq.opts).toEqual({ mfa: true });
    expect(createReq.input).not.toHaveProperty('userId');

    const payoutReq = liveScript.settlementPayoutRequest('11111111-1111-4111-8111-111111111111');
    expect(payoutReq.procedure).toBe('settlement.payout');
    expect(payoutReq.scopes).toEqual(['pay:payout']);
    expect(payoutReq.opts).toEqual({ mfa: true });
    expect(payoutReq.input).not.toHaveProperty('destination');

    // Verify both HMAC and Ed25519 auth headers produced by live-rail-e2e.mjs against the running local router.
    for (const headers of [
      liveScript.signedHeaders(createReq.scopes, {
        ...createReq.opts,
        userId: '22222222-2222-4222-8222-222222222221',
        edgePrivateKey: '',
        edgeSecret: EDGE_SECRET,
      }),
      liveScript.signedHeaders(createReq.scopes, {
        ...createReq.opts,
        userId: '22222222-2222-4222-8222-222222222222',
        edgePrivateKey: edgeKeys.privateKey,
        edgeMaxLifetimeSeconds: 300,
        edgeSecret: '',
      }),
    ]) {
      const res = await fetch(`${baseUrl}/trpc/${createReq.procedure}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(createReq.input),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { result?: { data?: { id?: string } } };
      expect(body.result?.data?.id).toBeTruthy();
    }
  });
});
