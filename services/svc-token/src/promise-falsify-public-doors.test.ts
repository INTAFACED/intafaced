import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger } from '@intafaced/ledger-client';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { createTokenRouter, type TokenRouterOptions } from './router.js';
import { TokenService } from './token-service.js';

const SECRET = 'token-promise-falsify-public-doors-secret-32';
const USER = '11111111-1111-4111-8111-111111111111';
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

describe('D26-P2-01g public doors (source)', () => {
  it('H8a money suite is not skip-green (no postgresAvailable / describe.skip)', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    expect(src).not.toMatch(/\bpostgresAvailable\s*\(/);
    expect(src).not.toMatch(/describe\.skip\s*\(/);
    expect(src).not.toMatch(/\bit\.skip\s*\(/);
  });
});

describe('D26-P2-01g public doors PG-hard', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase;
  let sql: TestDatabase['sql'];
  let token: TokenService;

  const options = { assetId: 'IFC', feeScheduleTtlMs: 0 };

  function principal(overrides: Partial<Principal> = {}): Principal {
    return {
      sub: USER,
      userId: USER,
      sid: '22222222-2222-4222-8222-222222222222',
      scopes: ['token:read'],
      tier: 'full',
      mfa: true,
      expiresAt: new Date('2099-01-01T00:00:00Z'),
      ...overrides,
    } as Principal;
  }

  function caller(p: Principal = principal(), doors: TokenRouterOptions = {}) {
    const raw = encodePrincipal(p);
    return createTokenRouter(token, doors).createCaller(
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
      TRUNCATE token.stakes RESTART IDENTITY CASCADE
    `;
    token = new TokenService(sql, new MemoryLedger(), options);
  });

  describe('the fee discount takes two founders', () => {
    // Catches: a discount one person sets alone, a missing approval answered as a crash, and an approval that is never
    // asked for or never accepted. The buyback and payout doors that went through the same approval left with #16684.
    it('refuses without an approval and with the same person twice, and stores it with a second founder', async () => {
      const [first, second] = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444'] as const;
      const founder = principal({ sub: first, userId: first, scopes: ['admin:read', 'admin:write'] });
      const schedule = {
        basis: 'staked' as const,
        tiers: [
          { minStake: '0', discountBps: 0 },
          { minStake: '1000', discountBps: 100 },
        ],
      };
      const before = await token.feeDiscountScheduleRow();
      const change = { schedule, expectedVersion: before.version };
      const approved = { ...change, approvalId: randomUUID(), operationId: 'fee-discount-1' };

      const refused = { code: 'PRECONDITION_FAILED' };
      await expect(caller(founder, { approvals: stubApprovalConsumer(second) }).feeDiscount.publish(change)).rejects.toMatchObject(refused);
      await expect(caller(founder).feeDiscount.publish(approved)).rejects.toMatchObject(refused);
      await expect(caller(founder, { approvals: stubApprovalConsumer(first) }).feeDiscount.publish(approved)).rejects.toMatchObject(
        refused,
      );
      expect(await token.feeDiscountScheduleRow()).toEqual(before);

      const stored = await caller(founder, { approvals: stubApprovalConsumer(second) }).feeDiscount.publish(approved);
      expect(stored).toMatchObject({ schedule, previousVersion: before.version, confirmOperatorId: second });
      expect(await token.feeDiscountScheduleRow()).toMatchObject({ version: stored.version });
      await sql`UPDATE token.token_params SET fee_discount_schedule = NULL WHERE id = true`;
    });
  });
});
