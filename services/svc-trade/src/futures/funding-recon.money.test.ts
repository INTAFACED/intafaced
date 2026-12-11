import { readdirSync, readFileSync } from 'node:fs';
import { postRecipeRequest, recipePosterOver } from '@intafaced/ledger-client/post-recipe';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryLedger, parseAmount as amt, recipes, type PostRequest } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  FUNDING_RATE_UNSET,
  FUNDING_RECON_DIVERGED,
  FUNDING_SURFACES,
  fundingRecipeForSurface,
  reconFundingSurfaces,
  requireOwnerFundingRate,
  settleCallsFromRecon,
} from './funding-recon.js';
import { planFundingSettlement, type FundingOpenPosition } from './funding-settlement.js';
import { fixedFundingRateSource } from './funding-rate-source.js';
import { memoryFundingMarginApplier, memoryFundingPeriodStore, runFundingTick } from './funding-tick.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));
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
      `H8a: svc-trade funding-recon is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

const OWNER_RATE = '0.0001';
const OWNER_MAX = '0.01';

const POSITIONS: readonly FundingOpenPosition[] = [
  {
    positionId: 'pos-long',
    userId: ALICE,
    side: 'long',
    size: amt('1'),
    entryPrice: amt('50000'),
    marginAsset: 'USDT',
  },
  {
    positionId: 'pos-short',
    userId: BOB,
    side: 'short',
    size: amt('1'),
    entryPrice: amt('50000'),
    marginAsset: 'USDT',
  },
];

const BASE = {
  periodId: 'mkt:2026-09-03T00:00:00.000Z',
  marketId: 'mkt',
  maxAbsRate: OWNER_MAX,
  positions: POSITIONS,
};

describe('funding recon hitch (source) — one recipe, no invented rate', () => {
  it('funding-recon.ts uses planFundingSettlement and does not invent a rate', () => {
    const plan = planFundingSettlement({
      periodId: BASE.periodId,
      marketId: BASE.marketId,
      rate: OWNER_RATE,
      maxAbsRate: OWNER_MAX,
      positions: POSITIONS,
    });
    expect(plan.length).toBeGreaterThan(0);
    for (const surface of FUNDING_SURFACES) {
      const check = fundingRecipeForSurface(surface, { ...BASE, rate: OWNER_RATE });
      expect(check, surface).toMatchObject({ ok: true, rate: OWNER_RATE, legs: plan });
    }
    expect(reconFundingSurfaces({ ...BASE, rate: OWNER_RATE })).toMatchObject({ ok: true, rate: OWNER_RATE, legs: plan });
    for (const rate of [undefined, null, '', '  ', 0]) {
      for (const surface of FUNDING_SURFACES) {
        expect(fundingRecipeForSurface(surface, { ...BASE, rate }), `${surface} ${String(rate)}`).toEqual({
          ok: false,
          code: FUNDING_RATE_UNSET,
          reason: expect.any(String),
        });
      }
      expect(() => requireOwnerFundingRate(rate)).toThrow(/unset/);
      expect(reconFundingSurfaces({ ...BASE, rate }), String(rate)).toMatchObject({ ok: false, code: FUNDING_RATE_UNSET });
    }
    const recon = reconFundingSurfaces({ ...BASE, rate: OWNER_RATE });
    if (!recon.ok) throw new Error('owner rate must reconcile');
    expect(settleCallsFromRecon(recon)).toEqual(plan.map((leg) => leg.call));
  });

  it('funding-tick.ts still plans via planFundingSettlement; no invented rate', async () => {
    const run = async (quote: { marketId: string; rate: string; periodId: string } | null) => {
      const posts: PostRequest[] = [];
      const result = await runFundingTick(
        {
          rates: fixedFundingRateSource(quote),
          positions: { listOpenForMarket: async () => [...POSITIONS] },
          periods: memoryFundingPeriodStore(),
          margins: memoryFundingMarginApplier(),
          maxAbsRate: OWNER_MAX,
          ledger: recipePosterOver({
            async post(req) {
              posts.push(req);
              return { id: req.idempotencyKey, idempotencyKey: req.idempotencyKey } as never;
            },
          }),
          now: () => new Date('2026-09-03T00:00:00.000Z'),
        },
        BASE.marketId,
      );
      return { result, posts };
    };
    const plan = planFundingSettlement({
      periodId: BASE.periodId,
      marketId: BASE.marketId,
      rate: OWNER_RATE,
      maxAbsRate: OWNER_MAX,
      positions: POSITIONS,
    });
    const settled = await run({ marketId: BASE.marketId, rate: OWNER_RATE, periodId: BASE.periodId });
    expect(settled.result).toMatchObject({ status: 'settled', rate: OWNER_RATE, legCount: plan.length });
    expect(settled.posts).toEqual(plan.map((leg) => postRecipeRequest(leg.call).request));
    const none = await run(null);
    expect(none.result).toMatchObject({ status: 'skipped', reason: 'no_rate' });
    expect(none.posts).toEqual([]);
    for (const rate of ['', '  ', 'not-a-rate']) {
      const blank = await run({ marketId: BASE.marketId, rate, periodId: BASE.periodId });
      expect(blank.posts, JSON.stringify(rate)).toEqual([]);
      expect(blank.result.status, JSON.stringify(rate)).not.toBe('settled');
    }
  });
});

describe('funding recon mill (hermetic)', () => {
  it('unset rate refuses all five surfaces the same way', () => {
    for (const surface of FUNDING_SURFACES) {
      expect(fundingRecipeForSurface(surface, { ...BASE, rate: undefined })).toMatchObject({
        ok: false,
        code: FUNDING_RATE_UNSET,
      });
      expect(fundingRecipeForSurface(surface, { ...BASE, rate: '' })).toMatchObject({
        ok: false,
        code: FUNDING_RATE_UNSET,
      });
    }
    expect(reconFundingSurfaces({ ...BASE, rate: null })).toMatchObject({ ok: false, code: FUNDING_RATE_UNSET });
    expect(() => requireOwnerFundingRate(undefined)).toThrow(/unset/);
  });

  it('published owner rate yields one fingerprint across predict/accrue/settle/correct/report', () => {
    const recon = reconFundingSurfaces({ ...BASE, rate: OWNER_RATE });
    expect(recon.ok).toBe(true);
    if (!recon.ok) return;
    expect(recon.rate).toBe(OWNER_RATE);
    expect(recon.legs.length).toBeGreaterThan(0);
    for (const surface of FUNDING_SURFACES) {
      const one = fundingRecipeForSurface(surface, { ...BASE, rate: OWNER_RATE });
      expect(one).toMatchObject({ ok: true, fingerprint: recon.fingerprint, rate: OWNER_RATE });
    }
  });

  it('divergent surface rate refuses rather than let UI/API/ledger disagree', () => {
    expect(
      reconFundingSurfaces({
        ...BASE,
        rate: OWNER_RATE,
        surfaceRates: { predict: '0.0002' },
      }),
    ).toMatchObject({ ok: false, code: FUNDING_RECON_DIVERGED });
    expect(
      reconFundingSurfaces({
        ...BASE,
        rate: OWNER_RATE,
        surfaceRates: { report: '' },
      }),
    ).toMatchObject({ ok: false, code: FUNDING_RECON_DIVERGED });
  });
});

describe('svc-trade funding recon F7 money', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;

  beforeAll(async () => {
    const admin = await openH8aAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'trade', url: admin.url, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  it('published owner rate: settle posts the recon recipe once; predict does not post', async () => {
    const ledger = new MemoryLedger();
    await ledger.post(
      recipes.deposit({ userId: ALICE, assetId: 'USDT', amount: amt('100'), rail: 'test', railRef: 'funding-recon-alice' }),
    );
    await ledger.post(recipes.futuresMarginLock({ positionId: 'pos-long', userId: ALICE, assetId: 'USDT', amount: amt('50') }));
    const recon = reconFundingSurfaces({ ...BASE, rate: OWNER_RATE });
    expect(recon.ok).toBe(true);
    if (!recon.ok) return;
    const predict = fundingRecipeForSurface('predict', { ...BASE, rate: OWNER_RATE });
    expect(predict.ok && predict.fingerprint).toBe(recon.fingerprint);
    expect(ledger.journal()).toHaveLength(2);
    for (const call of settleCallsFromRecon(recon)) {
      await recipePosterOver(ledger).postRecipe(call);
    }
    const pays = ledger.journal().filter((tx) => tx.reason === recipes.futuresFundingPay.name || tx.reason.includes('funding'));
    expect(pays.length).toBe(recon.legs.length);
  });
});
