import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import type { Context } from '@intafaced/contracts';
import {
  EMPTY_SAFE_MONEY_PREFERENCE,
  SAFE_MONEY_NAMESPACE,
  safeMoneyRequestId,
  type SafeMoneyPreferenceValue,
} from '@intafaced/contracts/safe-money-preferences';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from '../rank/rank-service.js';
import { createPreferencesRouter } from './preferences-router.js';

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) return 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const TEST_URL = testDatabaseUrl();
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '../../drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzleDir, file), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-safe-money-pg-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const NOW = Date.UTC(2026, 11, 26, 10, 0, 0);
const DAY_MS = 86_400_000;

function personContext(userId: string, scopes: readonly string[] = ['identity:read', 'identity:write']): Context {
  return {
    requestId: 'req-1',
    region: 'DE',
    service: null,
    principal: {
      userId,
      sessionId: 'sess-1',
      kycTier: 0,
      scopes: [...scopes] as never,
      region: 'DE',
    } as never,
  };
}

function serviceContext(service: Context['service']): Context {
  return {
    requestId: 'req-s2s',
    region: 'DE',
    service,
    principal: null,
  };
}

const available = await postgresAvailable(TEST_URL);

if (!available) {
  describe.skip('money.safe preferences (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: TEST_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, undefined, undefined, undefined, 5);
  await rank.seedTiers();
  const router = createPreferencesRouter(db.sql);
  let n = 0;
  const person = async () => {
    const handle = `sm${process.pid}${++n}`;
    return auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
  };

  afterAll(async () => {
    await db.drop();
  });

  describe('svc-identity money.safe preferences (Postgres)', () => {
    it('strictly isolates two people: neither can read or change the other person’s safe money, bills, or dismissals', async () => {
      const alice = await person();
      const bob = await person();
      const aliceCaller = router.createCaller(personContext(alice.userId));
      const bobCaller = router.createCaller(personContext(bob.userId));

      const aliceValue: SafeMoneyPreferenceValue = {
        ...EMPTY_SAFE_MONEY_PREFERENCE,
        target: '8000',
        targetUpdatedAt: NOW,
        bills: [{ id: 'bill:rent', name: 'Rent', amount: '2000', dueAt: NOW + 5 * DAY_MS, updatedAt: NOW }],
        silence: { ignored: { 'start:safe-shortfall': 3 } },
        dayOffered: true,
      };
      const storedAlice = await aliceCaller.preferences.set({
        namespace: SAFE_MONEY_NAMESPACE,
        value: aliceValue,
        ifVersion: 0,
        clientRequestId: safeMoneyRequestId(alice.userId, 0, aliceValue),
      });
      expect(storedAlice.version).toBe(1);
      expect(storedAlice.value).toEqual(aliceValue);

      // Bob reads money.safe -> completely empty (never sees Alice's $8,000, Rent, or dismissals)
      const bobEmpty = await bobCaller.preferences.get({ namespace: SAFE_MONEY_NAMESPACE });
      expect(bobEmpty).toEqual({ namespace: SAFE_MONEY_NAMESPACE, version: 0, value: null });

      // Bob writes his own $1,200 -> cannot overwrite Alice's $8,000
      const bobValue: SafeMoneyPreferenceValue = {
        ...EMPTY_SAFE_MONEY_PREFERENCE,
        target: '1200.50',
        targetUpdatedAt: NOW + 100,
        bills: [{ id: 'bill:phone', name: 'Phone', amount: '60', dueAt: NOW + 3 * DAY_MS, updatedAt: NOW + 100 }],
      };
      await bobCaller.preferences.set({
        namespace: SAFE_MONEY_NAMESPACE,
        value: bobValue,
        ifVersion: 0,
        clientRequestId: safeMoneyRequestId(bob.userId, 0, bobValue),
      });

      const aliceAfter = await aliceCaller.preferences.get({ namespace: SAFE_MONEY_NAMESPACE });
      expect(aliceAfter.version).toBe(1);
      expect(aliceAfter.value).toEqual(aliceValue);

      // Customer principal (Bob) CANNOT call preferences.safeMoneyFor to read Alice's data!
      await expect(bobCaller.preferences.safeMoneyFor({ userId: alice.userId })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

      // Unlisted service (svc-ops) CANNOT call preferences.safeMoneyFor!
      const opsCaller = router.createCaller(serviceContext('svc-ops'));
      await expect(opsCaller.preferences.safeMoneyFor({ userId: alice.userId })).rejects.toMatchObject({ code: 'FORBIDDEN' });

      // Authorized services (svc-trade, svc-notify) read exact per-person record (including case-insensitive UUID)
      const tradeCaller = router.createCaller(serviceContext('svc-trade'));
      const notifyCaller = router.createCaller(serviceContext('svc-notify'));
      const aliceFromTrade = await tradeCaller.preferences.safeMoneyFor({ userId: alice.userId.toUpperCase() });
      expect(aliceFromTrade.version).toBe(1);
      expect(aliceFromTrade.configured).toBe(true);
      expect(aliceFromTrade.target).toBe('8000');
      expect(aliceFromTrade.bills).toEqual(aliceValue.bills);
      expect(aliceFromTrade.silence).toEqual(aliceValue.silence);
      expect(aliceFromTrade.dayOffered).toBe(true);

      const bobFromNotify = await notifyCaller.preferences.safeMoneyFor({ userId: bob.userId });
      expect(bobFromNotify.version).toBe(1);
      expect(bobFromNotify.target).toBe('1200.50');
      expect(bobFromNotify.bills).toEqual(bobValue.bills);
    });

    it('enforces exact decimals, idempotency, and concurrent CAS convergence', async () => {
      const user = await person();
      const caller = router.createCaller(personContext(user.userId));

      // Reject JS numbers and negative decimals
      await expect(
        caller.preferences.set({
          namespace: SAFE_MONEY_NAMESPACE,
          value: { ...EMPTY_SAFE_MONEY_PREFERENCE, target: 5000 },
          ifVersion: 0,
          clientRequestId: 'bad-num',
        }),
      ).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });

      const v1: SafeMoneyPreferenceValue = { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '5000', targetUpdatedAt: NOW };
      const req1 = safeMoneyRequestId(user.userId, 0, v1);
      const first = await caller.preferences.set({ namespace: SAFE_MONEY_NAMESPACE, value: v1, ifVersion: 0, clientRequestId: req1 });
      expect(first.version).toBe(1);
      // Idempotent retry returns same stored version 1
      const replay = await caller.preferences.set({ namespace: SAFE_MONEY_NAMESPACE, value: v1, ifVersion: 0, clientRequestId: req1 });
      expect(replay.version).toBe(1);

      // Two simultaneous devices racing on ifVersion: 1 -> exactly one wins, other gets CONFLICT
      const v2a: SafeMoneyPreferenceValue = { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '8000', targetUpdatedAt: NOW + 10 };
      const v2b: SafeMoneyPreferenceValue = { ...EMPTY_SAFE_MONEY_PREFERENCE, target: '6500', targetUpdatedAt: NOW + 10 };
      const results = await Promise.allSettled([
        caller.preferences.set({
          namespace: SAFE_MONEY_NAMESPACE,
          value: v2a,
          ifVersion: 1,
          clientRequestId: safeMoneyRequestId(user.userId, 1, v2a),
        }),
        caller.preferences.set({
          namespace: SAFE_MONEY_NAMESPACE,
          value: v2b,
          ifVersion: 1,
          clientRequestId: safeMoneyRequestId(user.userId, 1, v2b),
        }),
      ]);
      const fulfilled = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: 'CONFLICT' });

      const readAfter = await caller.preferences.get({ namespace: SAFE_MONEY_NAMESPACE });
      expect(readAfter.version).toBe(2);
      expect(['8000', '6500']).toContain((readAfter.value as SafeMoneyPreferenceValue).target);
    });
  });
}
