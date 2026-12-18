import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { fastifyTRPCPlugin, type FastifyTRPCPluginOptions } from '@trpc/server/adapters/fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { partial } from '@intafaced/service-kit/testing';
import { MemoryLedger, formatAmount, houseFees, parseAmount, recipes, rewardsEngine, userAvailable } from '@intafaced/ledger-client';
import type { AuthService } from '../auth/auth-service.js';
import { stubActionApprovals } from '../auth/privileged-dual-control.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { affiliatePayoutLedgerOver, createLedgerClient } from '../ledger-client.js';
import { fakeLedgerDoor, type DoorCall } from '../ledger-door-fake.js';
import type { RankService } from '../rank/rank-service.js';
import { createIdentityRouter, type IdentityRouter } from '../router.js';
import { MemoryAccrualStore, SqlAccrualStore, type AccrualStore } from './accrual-store.js';
import { AffiliatePayoutRefuseError } from './admin-tree-read.js';
import { accrueCommission, type CommissionRow } from './commission.js';
import type { AccrualTierLaw } from './commission-rate-law.js';
import type { FreezeService } from './freeze-service.js';
import { MAX_PAYOUT_TIER_DEPTH, planAffiliatePayout, postAffiliatePayout } from './payout-engine.js';
import { AFFILIATE_PRODUCER_PATH, registerAffiliateProducerAccrue } from './producer-accrue.js';
import { AFFILIATE_PRODUCER_PAYOUT_PATH, registerAffiliateProducerPayout } from './producer-payout.js';
import type { ReferralService } from './referral-service.js';

const SECRET = 'test-internal-service-secret-32ch!!';
const LEDGER_SECRET = 'ledger-internal-service-secret-32!!';
const OPERATOR = '22222222-2222-4222-8222-222222222222';
const SESSION = '44444444-4444-4444-8444-444444444444';
const PAYER = '00000000-0000-4000-8000-00000000000a';
const OTHER_PAYER = '00000000-0000-4000-8000-00000000000e';
const HOP0 = '00000000-0000-4000-8000-00000000000b';
const HOP1 = '00000000-0000-4000-8000-00000000000c';
const FEE = 'fee-evt-receipt-proof-4545';
const ASSET = 'USDT';

const AUTH_CONFIG = {
  secret: 'receipt-proof-4545-jwt-secret-32ch!',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const PUBLISHED: AccrualTierLaw = {
  published: true,
  tiers: [
    { hop: 0, rate: '0.130' },
    { hop: 1, rate: '0.07' },
  ],
};

function row(over: Partial<CommissionRow> = {}): CommissionRow {
  return {
    feeEventId: FEE,
    beneficiaryId: HOP0,
    payerId: PAYER,
    hop: 0,
    rate: '0.130',
    feeAmount: '100',
    commissionAmount: '13',
    asset: ASSET,
    accruedAt: new Date('2026-12-01T00:00:00.000Z'),
    sourceModule: 'trade',
    ...over,
  };
}

async function fundedLedger(feeAmount = '100', sourceModule = 'trade'): Promise<MemoryLedger> {
  const ledger = new MemoryLedger();
  await ledger.post(
    recipes.deposit({
      userId: PAYER,
      assetId: ASSET,
      amount: parseAmount('1000'),
      rail: 'crypto-native',
      railRef: 'seed-4545',
    }),
  );
  await ledger.post(
    recipes.feeCharge({
      mode: 'asset',
      chargeId: FEE,
      userId: PAYER,
      module: sourceModule,
      assetId: ASSET,
      amount: parseAmount(feeAmount),
    }),
  );
  return ledger;
}

async function bal(ledger: MemoryLedger, ref: Parameters<MemoryLedger['balance']>[0]): Promise<string> {
  return formatAmount((await ledger.balance(ref)).amount);
}

function accountsOf() {
  return {
    accountState: async (userId: string) => ({ userId, status: 'active' as const, kycTier: 'basic' as const, archived: false }),
  };
}

function signedProducerPost(path: string, body: unknown, service = 'svc-trade') {
  const payload = JSON.stringify(body);
  return {
    method: 'POST' as const,
    url: path,
    headers: { ...serviceAuthHeadersForBody(service, SECRET, payload), 'content-type': 'application/json' },
    payload,
  };
}

async function mountTrpcHttp(opts: {
  store: MemoryAccrualStore;
  ledger?: ReturnType<typeof createLedgerClient> | ReturnType<typeof affiliatePayoutLedgerOver>;
  programmeDepth?: number;
  freeze?: FreezeService;
}) {
  const auth = partial<AuthService>(accountsOf());
  const router = createIdentityRouter(auth, partial<RankService>({}), {
    actionApprovals: stubActionApprovals(),
    registrationOpen: true,
    accruals: opts.store,
    accrualTierLaw: PUBLISHED,
    programmeDepth: 'programmeDepth' in opts ? opts.programmeDepth : 5,
    ledger: opts.ledger,
    freeze: opts.freeze ?? partial<FreezeService>({ frozenIds: async () => new Set<string>() }),
    referral: partial<ReferralService>({ loadParentMap: async () => new Map([[PAYER, HOP0]]) }),
  });
  const { token } = await issueAccessToken(
    { userId: OPERATOR, sessionId: SESSION, scopes: ['admin:write', 'admin:read'], tier: 'none', mfa: true },
    AUTH_CONFIG,
  );
  const principal = await verifyAccessToken(token, AUTH_CONFIG);
  const app = Fastify({ logger: false });
  retainRawBody(app);
  await app.register(fastifyTRPCPlugin, {
    prefix: '/trpc',
    trpcOptions: {
      router,
      createContext: () => ({ principal, service: null, region: 'DE', requestId: 'req-4545' }),
    } satisfies FastifyTRPCPluginOptions<IdentityRouter>['trpcOptions'],
  });
  await app.ready();
  return app;
}

describe('issue #4545: payout depth, duplicate beneficiary/hop, and absent freeze roster', () => {
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_PAYOUT_TIER_DEPTH + 1])(
    'planAffiliatePayout refuses invalid/noninteger maxTierDepth (%s)',
    (badDepth) => {
      try {
        planAffiliatePayout({
          feeEventId: FEE,
          rows: [row()],
          law: PUBLISHED,
          frozenBeneficiaryIds: new Set<string>(),
          maxTierDepth: badDepth,
        });
        expect.unreachable(`must refuse maxTierDepth=${String(badDepth)}`);
      } catch (err) {
        expect(err).toBeInstanceOf(AffiliatePayoutRefuseError);
        expect((err as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.invalid');
      }
    },
  );

  it.each([-1, 0.5, Number.NaN])('planAffiliatePayout refuses invalid/noninteger row.hop (%s)', (badHop) => {
    const badLaw: AccrualTierLaw = { published: true, tiers: [{ hop: badHop, rate: '0.130' }] };
    try {
      planAffiliatePayout({
        feeEventId: FEE,
        rows: [row({ hop: badHop })],
        law: badLaw,
        frozenBeneficiaryIds: new Set<string>(),
      });
      expect.unreachable(`must refuse hop=${String(badHop)}`);
    } catch (err) {
      expect(err).toBeInstanceOf(AffiliatePayoutRefuseError);
      expect((err as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.invalid');
    }
  });

  it('planAffiliatePayout refuses duplicate beneficiary across hops', () => {
    const dupBeneficiary: CommissionRow[] = [
      row({ hop: 0, beneficiaryId: HOP0, rate: '0.130', commissionAmount: '13' }),
      row({ hop: 1, beneficiaryId: HOP0, rate: '0.07', commissionAmount: '7' }),
    ];
    try {
      planAffiliatePayout({
        feeEventId: FEE,
        rows: dupBeneficiary,
        law: PUBLISHED,
        frozenBeneficiaryIds: new Set<string>(),
      });
      expect.unreachable('must refuse duplicate beneficiary across hops');
    } catch (err) {
      expect(err).toBeInstanceOf(AffiliatePayoutRefuseError);
      expect((err as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.invalid');
    }
  });

  it('planAffiliatePayout refuses multiple beneficiaries at one hop', () => {
    const multiAtHop0: CommissionRow[] = [row({ hop: 0, beneficiaryId: HOP0 }), row({ hop: 0, beneficiaryId: HOP1 })];
    try {
      planAffiliatePayout({
        feeEventId: FEE,
        rows: multiAtHop0,
        law: PUBLISHED,
        frozenBeneficiaryIds: new Set<string>(),
      });
      expect.unreachable('must refuse multiple beneficiaries at one hop');
    } catch (err) {
      expect(err).toBeInstanceOf(AffiliatePayoutRefuseError);
      expect((err as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.invalid');
    }
  });

  it('planAffiliatePayout refuses conflicting payerId across rows of one feeEvent', () => {
    const mixedPayer: CommissionRow[] = [
      row({ hop: 0, beneficiaryId: HOP0, payerId: PAYER }),
      row({ hop: 1, beneficiaryId: HOP1, payerId: OTHER_PAYER, rate: '0.07', commissionAmount: '7' }),
    ];
    try {
      planAffiliatePayout({
        feeEventId: FEE,
        rows: mixedPayer,
        law: PUBLISHED,
        frozenBeneficiaryIds: new Set<string>(),
      });
      expect.unreachable('must refuse mixed payerId on one fee event');
    } catch (err) {
      expect(err).toBeInstanceOf(AffiliatePayoutRefuseError);
      expect((err as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.invalid');
    }
  });

  it('planAffiliatePayout refuses absent freeze roster without claiming omitted means empty', () => {
    try {
      planAffiliatePayout({
        feeEventId: FEE,
        rows: [row()],
        law: PUBLISHED,
        frozenBeneficiaryIds: undefined as never,
      });
      expect.unreachable('must refuse absent freeze roster');
    } catch (err) {
      expect(err).toBeInstanceOf(AffiliatePayoutRefuseError);
      expect((err as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.freeze_unwired');
    }
  });

  it.each([0, -1, 1.5, Number.NaN, MAX_PAYOUT_TIER_DEPTH + 1])(
    'HTTP producer payout refuses invalid/noninteger programmeDepth (%s) and moves nothing',
    async (badDepth) => {
      const store = new MemoryAccrualStore();
      await store.saveRows([row()]);
      const ledger = await fundedLedger();
      const f = Fastify({ logger: false });
      registerAffiliateProducerPayout(f, {
        internalSecret: SECRET,
        freeze: { frozenIds: async () => new Set<string>() },
        accounts: accountsOf(),
        accruals: store,
        accrualTierLaw: PUBLISHED,
        programmeDepth: badDepth,
        ledger: affiliatePayoutLedgerOver(ledger),
      });
      await f.ready();
      try {
        const res = await f.inject(signedProducerPost(AFFILIATE_PRODUCER_PAYOUT_PATH, { feeEventId: FEE }));
        expect(res.statusCode).toBe(400);
        expect(res.json()).toMatchObject({ code: 'affiliate.programme_depth_invalid' });
        expect(await bal(ledger, userAvailable(HOP0, ASSET))).toBe('0');
        expect(await bal(ledger, houseFees('trade', ASSET))).toBe('100');
      } finally {
        await f.close();
      }
    },
  );

  it.each([0, 1.5, MAX_PAYOUT_TIER_DEPTH + 1])(
    'HTTP tRPC affiliates.payout refuses invalid/noninteger programmeDepth (%s) and moves nothing',
    async (badDepth) => {
      const store = new MemoryAccrualStore();
      await store.saveRows([row()]);
      const ledger = await fundedLedger();
      const app = await mountTrpcHttp({ store, ledger: affiliatePayoutLedgerOver(ledger), programmeDepth: badDepth });
      try {
        const res = await app.inject({
          method: 'POST',
          url: '/trpc/affiliates.payout',
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify({ feeEventId: FEE, approvalId: 'appr-1', operationId: 'op-1' }),
        });
        expect(res.statusCode).toBe(400);
        expect(await bal(ledger, userAvailable(HOP0, ASSET))).toBe('0');
      } finally {
        await app.close();
      }
    },
  );

  it('HTTP producer payout refuses absent freeze service with 412 freeze_unwired and moves nothing', async () => {
    const store = new MemoryAccrualStore();
    await store.saveRows([row()]);
    const ledger = await fundedLedger();
    const f = Fastify({ logger: false });
    registerAffiliateProducerPayout(f, {
      internalSecret: SECRET,
      freeze: undefined,
      accounts: accountsOf(),
      accruals: store,
      accrualTierLaw: PUBLISHED,
      programmeDepth: 5,
      ledger: affiliatePayoutLedgerOver(ledger),
    });
    await f.ready();
    try {
      const res = await f.inject(signedProducerPost(AFFILIATE_PRODUCER_PAYOUT_PATH, { feeEventId: FEE }));
      expect(res.statusCode).toBe(412);
      expect(res.json()).toMatchObject({ code: 'affiliate.payout.freeze_unwired' });
      expect(await bal(ledger, userAvailable(HOP0, ASSET))).toBe('0');
    } finally {
      await f.close();
    }
  });
});

function accrualConflictContract(name: string, make: () => Promise<AccrualStore>, onEach?: () => Promise<void>) {
  describe(`${name}: conflicting durable accrual terms (#4545)`, () => {
    if (onEach) {
      beforeEach(async () => {
        await onEach();
      });
    }

    it('refuses conflicting feeAmount / commissionAmount on the same feeEventId and preserves original immutable terms', async () => {
      const store = await make();
      const original = row({ feeAmount: '100', rate: '0.130', commissionAmount: '13' });
      expect(await store.saveRows([original])).toBe(1);

      const corrected = row({ feeAmount: '200', rate: '0.130', commissionAmount: '26' });
      await expect(store.saveRows([corrected])).rejects.toMatchObject({ code: 'affiliate.accrual.conflict' });

      const stored = await store.listByFeeEvent(FEE);
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ feeAmount: '100', commissionAmount: '13', beneficiaryId: HOP0 });
    });

    it('refuses a second hop whose asset, payerId, feeAmount, or sourceModule conflicts with stored rows', async () => {
      const store = await make();
      expect(await store.saveRows([row({ hop: 0, beneficiaryId: HOP0, asset: 'USDT', sourceModule: 'trade' })])).toBe(1);

      await expect(
        store.saveRows([row({ hop: 1, beneficiaryId: HOP1, rate: '0.07', commissionAmount: '7', asset: 'USDC' })]),
      ).rejects.toMatchObject({ code: 'affiliate.accrual.conflict' });
      await expect(
        store.saveRows([row({ hop: 1, beneficiaryId: HOP1, rate: '0.07', commissionAmount: '7', sourceModule: 'pay' })]),
      ).rejects.toMatchObject({ code: 'affiliate.accrual.conflict' });
      await expect(
        store.saveRows([row({ hop: 1, beneficiaryId: HOP1, rate: '0.07', commissionAmount: '7', payerId: OTHER_PAYER })]),
      ).rejects.toMatchObject({ code: 'affiliate.accrual.conflict' });

      expect(await store.listByFeeEvent(FEE)).toHaveLength(1);
    });

    it('refuses saving the same beneficiary at two hops on one feeEventId', async () => {
      const store = await make();
      expect(await store.saveRows([row({ hop: 0, beneficiaryId: HOP0 })])).toBe(1);
      await expect(store.saveRows([row({ hop: 1, beneficiaryId: HOP0, rate: '0.07', commissionAmount: '7' })])).rejects.toMatchObject({
        code: 'affiliate.accrual.conflict',
      });
      expect(await store.listByFeeEvent(FEE)).toHaveLength(1);
    });
  });
}

accrualConflictContract('MemoryAccrualStore', async () => new MemoryAccrualStore());

const URL_PG = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

if (!(await postgresAvailable(URL_PG))) {
  describe.skip('SqlAccrualStore conflict contract (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db = await createTestDb({
    service: 'identity',
    url: URL_PG,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  afterAll(async () => {
    await db.drop();
  });
  accrualConflictContract(
    'SqlAccrualStore',
    async () => new SqlAccrualStore(db.sql),
    async () => {
      await db.truncateAll();
    },
  );

  // Catches: a payout that failed leaving no mark on the commission, so nobody can tell it is still owed; the callers swallow the error and no type ties the row to the ledger.
  it('a commission row says owed after a failed payout call, and paid with its ledger transaction after one that works', async () => {
    await db.truncateAll();
    const store = new SqlAccrualStore(db.sql);
    await store.saveRows([row()]);
    const book = await fundedLedger();
    const working = affiliatePayoutLedgerOver(book);
    let down = true;
    const f = Fastify({ logger: false });
    registerAffiliateProducerPayout(f, {
      internalSecret: SECRET,
      freeze: { frozenIds: async () => new Set<string>() },
      accounts: accountsOf(),
      accruals: store,
      accrualTierLaw: PUBLISHED,
      programmeDepth: 5,
      ledger: {
        ...working,
        postRecipe: (call) => (down ? Promise.reject(new Error('fetch failed')) : working.postRecipe(call)),
      },
    });
    await f.ready();
    const rowSays = async () => (await db.sql`SELECT * FROM affiliate_commission_accruals`)[0];
    try {
      const failed = await f.inject(signedProducerPost(AFFILIATE_PRODUCER_PAYOUT_PATH, { feeEventId: FEE }));
      expect(failed.statusCode).toBe(503);
      expect(await rowSays()).toMatchObject({ payout_status: 'owed', payout_tx_id: null });
      down = false;
      const worked = await f.inject(signedProducerPost(AFFILIATE_PRODUCER_PAYOUT_PATH, { feeEventId: FEE }));
      expect(worked.statusCode).toBe(200);
      expect(await rowSays()).toMatchObject({ payout_status: 'paid', payout_tx_id: expect.any(String), payout_reason: null });
      expect(await bal(book, userAvailable(HOP0, ASSET))).toBe('13');
    } finally {
      await f.close();
    }
  });
}

describe('issue #4545: HTTP accrue doors refuse conflicting durable terms', () => {
  it('producer accrue returns 409 affiliate.accrual.conflict on a corrected feeAmount for an existing feeEventId', async () => {
    const store = new MemoryAccrualStore();
    const f = Fastify({ logger: false });
    registerAffiliateProducerAccrue(f, {
      internalSecret: SECRET,
      referral: { loadParentMap: async () => new Map([[PAYER, HOP0]]) },
      freeze: { frozenIds: async () => new Set<string>() },
      accruals: store,
      accrualTierLaw: PUBLISHED,
      programmeDepth: 5,
    });
    await f.ready();
    try {
      const first = await f.inject(
        signedProducerPost(AFFILIATE_PRODUCER_PATH, {
          feeEventId: FEE,
          userId: PAYER,
          feeAmount: '100',
          asset: ASSET,
          sourceModule: 'trade',
        }),
      );
      expect(first.statusCode).toBe(200);

      const conflicting = await f.inject(
        signedProducerPost(AFFILIATE_PRODUCER_PATH, {
          feeEventId: FEE,
          userId: PAYER,
          feeAmount: '200',
          asset: ASSET,
          sourceModule: 'trade',
        }),
      );
      expect(conflicting.statusCode).toBe(409);
      expect(conflicting.json()).toMatchObject({ code: 'affiliate.accrual.conflict' });

      const stored = await store.listByFeeEvent(FEE);
      expect(stored).toHaveLength(1);
      expect(stored[0]!.commissionAmount).toBe('13');
    } finally {
      await f.close();
    }
  });

  it('HTTP tRPC affiliates.accrue returns 409 CONFLICT on conflicting durable accrual terms', async () => {
    const store = new MemoryAccrualStore();
    const app = await mountTrpcHttp({ store });
    try {
      const first = await app.inject({
        method: 'POST',
        url: '/trpc/affiliates.accrue',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ feeEventId: FEE, userId: PAYER, feeAmount: '100', asset: ASSET, sourceModule: 'trade' }),
      });
      expect(first.statusCode).toBe(200);

      const conflicting = await app.inject({
        method: 'POST',
        url: '/trpc/affiliates.accrue',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ feeEventId: FEE, userId: PAYER, feeAmount: '200', asset: ASSET, sourceModule: 'trade' }),
      });
      expect(conflicting.statusCode).toBe(409);
      const stored = await store.listByFeeEvent(FEE);
      expect(stored).toHaveLength(1);
      expect(stored[0]!.commissionAmount).toBe('13');
    } finally {
      await app.close();
    }
  });
});

describe('issue #4545: original-key receipt proof and lost ACK reconciliation over HTTP', () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('getTxReceiptByKey returns real fields only — no invented balanceAfter or blank entry id — and refuses blank account/asset', async () => {
    const ledger = await fundedLedger();
    const calls: DoorCall[] = [];
    const baseDoor = fakeLedgerDoor(ledger, LEDGER_SECRET, calls);
    globalThis.fetch = baseDoor;

    const httpLedger = createLedgerClient('http://ledger.test', LEDGER_SECRET, undefined);
    const plan = planAffiliatePayout({
      feeEventId: FEE,
      rows: [row()],
      law: PUBLISHED,
      frozenBeneficiaryIds: new Set<string>(),
    });
    const paid = await postAffiliatePayout(httpLedger, plan);
    const receipt = await httpLedger.getTxReceiptByKey(paid.idempotencyKeys[0]!);
    expect(receipt).not.toBeNull();
    expect(receipt!.entries).toHaveLength(2);
    for (const entry of receipt!.entries) {
      expect('balanceAfter' in entry).toBe(false);
      expect('id' in entry).toBe(false);
      expect(entry.accountId.trim()).not.toBe('');
      expect(entry.assetId).toBe(ASSET);
    }

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const res = await baseDoor(input, init);
      if (new URL(String(input)).pathname === '/trpc/txById') {
        const body = (await res.json()) as { entries: Array<Record<string, unknown>> };
        return new Response(JSON.stringify({ ...body, entries: [{ ...body.entries[0]!, assetId: '' }, body.entries[1]!] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return res;
    }) as typeof fetch;
    await expect(httpLedger.getTxReceiptByKey(paid.idempotencyKeys[0]!)).rejects.toThrow(/malformed/);
  });

  it('reconciles a lost sweep acknowledgement by exact original key, accounts, entries, asset and amount before completing payout', async () => {
    const ledger = await fundedLedger();
    const calls: DoorCall[] = [];
    const baseDoor = fakeLedgerDoor(ledger, LEDGER_SECRET, calls);

    let sweepPosts = 0;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (path === '/trpc/postRecipe' && body.recipe === 'sweepFeesToRewards') {
        sweepPosts += 1;
        if (sweepPosts === 1) {
          await baseDoor(input, init);
          return new Response(JSON.stringify({ malformed: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
      }
      return baseDoor(input, init);
    }) as typeof fetch;

    const httpLedger = createLedgerClient('http://ledger.test', LEDGER_SECRET, undefined);
    const plan = planAffiliatePayout({
      feeEventId: FEE,
      rows: [row()],
      law: PUBLISHED,
      frozenBeneficiaryIds: new Set<string>(),
    });

    const receipt = await postAffiliatePayout(httpLedger, plan);
    expect(receipt.totalCommission).toBe('13');
    expect(receipt.txIds).toHaveLength(2);
    expect(sweepPosts).toBe(1);
    expect(calls.some((c) => c.path === '/trpc/txByKey')).toBe(true);
    expect(calls.some((c) => c.path === '/trpc/txById')).toBe(true);
    expect(await bal(ledger, houseFees('trade', ASSET))).toBe('87');
    expect(await bal(ledger, rewardsEngine(ASSET))).toBe('0');
    expect(await bal(ledger, userAvailable(HOP0, ASSET))).toBe('13');
    expect(ledger.reconcile()).toEqual({ ok: true });
  });

  it('keeps an absent receipt after lost ACK unknown and never resends under a fresh key', async () => {
    const ledger = await fundedLedger();
    const calls: DoorCall[] = [];
    const baseDoor = fakeLedgerDoor(ledger, LEDGER_SECRET, calls);
    let postCalls = 0;

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === '/trpc/postRecipe') {
        postCalls += 1;
        return new Response(JSON.stringify({ malformed: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return baseDoor(input, init);
    }) as typeof fetch;

    const httpLedger = createLedgerClient('http://ledger.test', LEDGER_SECRET, undefined);
    const plan = planAffiliatePayout({
      feeEventId: FEE,
      rows: [row()],
      law: PUBLISHED,
      frozenBeneficiaryIds: new Set<string>(),
    });

    const err = await postAffiliatePayout(httpLedger, plan).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AffiliatePayoutRefuseError);
    expect((err as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.outcome_unknown');
    expect(postCalls).toBe(1);
    expect(await bal(ledger, houseFees('trade', ASSET))).toBe('100');
    expect(await bal(ledger, userAvailable(HOP0, ASSET))).toBe('0');
  });

  it.each([
    ['omitted/empty entries', (body: Record<string, unknown>) => ({ ...body, entries: [] })],
    [
      'wrong asset',
      (body: Record<string, unknown>) => ({
        ...body,
        entries: (body.entries as Array<Record<string, unknown>>).map((e) => ({ ...e, assetId: 'USDC' })),
      }),
    ],
    [
      'wrong amount',
      (body: Record<string, unknown>) => ({
        ...body,
        entries: (body.entries as Array<Record<string, unknown>>).map((e) => ({ ...e, amount: '99' })),
      }),
    ],
    [
      'wrong accountId',
      (body: Record<string, unknown>) => ({
        ...body,
        entries: (body.entries as Array<Record<string, unknown>>).map((e, i) => (i === 0 ? { ...e, accountId: 'wrong-acct' } : e)),
      }),
    ],
  ])('refuses a mismatched reconciled receipt (%s) as unknown instead of reporting paid', async (_label, tamper) => {
    const ledger = await fundedLedger();
    const baseDoor = fakeLedgerDoor(ledger, LEDGER_SECRET, []);

    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === '/trpc/postRecipe') {
        await baseDoor(input, init);
        return new Response(JSON.stringify({ malformed: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      const res = await baseDoor(input, init);
      if (path === '/trpc/txById') {
        const json = (await res.json()) as Record<string, unknown>;
        return new Response(JSON.stringify(tamper(json)), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return res;
    }) as typeof fetch;

    const httpLedger = createLedgerClient('http://ledger.test', LEDGER_SECRET, undefined);
    const plan = planAffiliatePayout({
      feeEventId: FEE,
      rows: [row()],
      law: PUBLISHED,
      frozenBeneficiaryIds: new Set<string>(),
    });

    const err = await postAffiliatePayout(httpLedger, plan).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AffiliatePayoutRefuseError);
    expect((err as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.outcome_unknown');
  });

  it('a corrected commission cannot pay twice under strict ledger (idempotency_conflict) nor report its new amount from an old accepted tx', async () => {
    const strictLedger = await fundedLedger('200');
    globalThis.fetch = fakeLedgerDoor(strictLedger, LEDGER_SECRET, []);
    const strictClient = createLedgerClient('http://ledger.test', LEDGER_SECRET, undefined);

    const originalRows = accrueCommission({
      fee: {
        feeEventId: FEE,
        userId: PAYER,
        feeAmount: '100',
        asset: ASSET,
        sourceModule: 'trade',
        at: new Date('2026-12-01T00:00:00.000Z'),
      },
      parent: new Map([[PAYER, HOP0]]),
      tiers: [{ hop: 0, rate: '0.130' }],
    });
    const originalPlan = planAffiliatePayout({
      feeEventId: FEE,
      rows: originalRows,
      law: PUBLISHED,
      frozenBeneficiaryIds: new Set<string>(),
    });
    const correctedPlan = planAffiliatePayout({
      feeEventId: FEE,
      rows: [row({ feeAmount: '200', commissionAmount: '26' })],
      law: PUBLISHED,
      frozenBeneficiaryIds: new Set<string>(),
    });

    expect((await postAffiliatePayout(strictClient, originalPlan)).totalCommission).toBe('13');
    const conflictErr = await postAffiliatePayout(strictClient, correctedPlan).catch((e: unknown) => e);
    expect(conflictErr).toBeInstanceOf(AffiliatePayoutRefuseError);
    expect((conflictErr as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.idempotency_conflict');
    expect(await bal(strictLedger, userAvailable(HOP0, ASSET))).toBe('13');

    const detectLedger = new MemoryLedger({ idempotencyConflict: 'detect' });
    await detectLedger.post(
      recipes.deposit({
        userId: PAYER,
        assetId: ASSET,
        amount: parseAmount('1000'),
        rail: 'crypto-native',
        railRef: 'seed-corrected',
      }),
    );
    await detectLedger.post(
      recipes.feeCharge({
        mode: 'asset',
        chargeId: FEE,
        userId: PAYER,
        module: 'trade',
        assetId: ASSET,
        amount: parseAmount('200'),
      }),
    );
    globalThis.fetch = fakeLedgerDoor(detectLedger, LEDGER_SECRET, []);
    const detectClient = createLedgerClient('http://ledger.test', LEDGER_SECRET, undefined);

    expect((await postAffiliatePayout(detectClient, originalPlan)).totalCommission).toBe('13');
    const mismatchErr = await postAffiliatePayout(detectClient, correctedPlan).catch((e: unknown) => e);
    expect(mismatchErr).toBeInstanceOf(AffiliatePayoutRefuseError);
    expect((mismatchErr as AffiliatePayoutRefuseError).code).toBe('affiliate.payout.outcome_unknown');
    expect(await bal(detectLedger, userAvailable(HOP0, ASSET))).toBe('13');
  });

  it('HTTP producer payout follows the same original-key receipt proof on lost payout ACK and absent receipt', async () => {
    const ledger = await fundedLedger();
    const calls: DoorCall[] = [];
    const baseDoor = fakeLedgerDoor(ledger, LEDGER_SECRET, calls);

    let payoutPosts = 0;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (path === '/trpc/postRecipe' && body.recipe === 'rewardPay') {
        payoutPosts += 1;
        if (payoutPosts === 1) {
          await baseDoor(input, init);
          return new Response(JSON.stringify({ malformed: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
      }
      return baseDoor(input, init);
    }) as typeof fetch;

    const store = new MemoryAccrualStore();
    await store.saveRows([row()]);
    const f = Fastify({ logger: false });
    registerAffiliateProducerPayout(f, {
      internalSecret: SECRET,
      freeze: { frozenIds: async () => new Set<string>() },
      accounts: accountsOf(),
      accruals: store,
      accrualTierLaw: PUBLISHED,
      programmeDepth: 5,
      ledger: createLedgerClient('http://ledger.test', LEDGER_SECRET, undefined),
    });
    await f.ready();
    try {
      const res = await f.inject(signedProducerPost(AFFILIATE_PRODUCER_PAYOUT_PATH, { feeEventId: FEE }));
      expect(res.statusCode).toBe(200);
      const body = res.json() as Record<string, unknown>;
      expect(body).toMatchObject({ posted: true, totalCommission: '13', feeEventId: FEE, asset: ASSET });
      expect(JSON.stringify(body)).not.toContain('balanceAfter');
      expect(calls.some((c) => c.path === '/trpc/txByKey')).toBe(true);
      expect(await bal(ledger, userAvailable(HOP0, ASSET))).toBe('13');
      expect(await bal(ledger, houseFees('trade', ASSET))).toBe('87');
    } finally {
      await f.close();
    }
  });

  it('HTTP tRPC affiliates.payout reconciles lost sweep ACK by exact original-key receipt', async () => {
    const ledger = await fundedLedger();
    const calls: DoorCall[] = [];
    const baseDoor = fakeLedgerDoor(ledger, LEDGER_SECRET, calls);

    let sweepPosts = 0;
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      if (path === '/trpc/postRecipe' && body.recipe === 'sweepFeesToRewards') {
        sweepPosts += 1;
        if (sweepPosts === 1) {
          await baseDoor(input, init);
          return new Response(JSON.stringify({ malformed: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
      }
      return baseDoor(input, init);
    }) as typeof fetch;

    const store = new MemoryAccrualStore();
    await store.saveRows([row()]);
    const app = await mountTrpcHttp({ store, ledger: createLedgerClient('http://ledger.test', LEDGER_SECRET, undefined) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/trpc/affiliates.payout',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ feeEventId: FEE, approvalId: 'appr-1', operationId: 'op-1' }),
      });
      expect(res.statusCode).toBe(200);
      expect(calls.some((c) => c.path === '/trpc/txByKey')).toBe(true);
      expect(await bal(ledger, userAvailable(HOP0, ASSET))).toBe('13');
      expect(await bal(ledger, houseFees('trade', ASSET))).toBe('87');
    } finally {
      await app.close();
    }
  });
});
