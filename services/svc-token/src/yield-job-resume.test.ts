import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import {
  MemoryLedger,
  houseFees,
  parseAmount as amt,
  recipes,
  rewardsEngine,
  userAvailable,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BUYBACK_PARAMS } from './economics/buyback.js';
import { DEFAULT_EMISSION_PARAMS } from './economics/emission.js';
import { TokenService } from './token-service.js';
import { testVoteSignatures } from './vote-signature.testkit.js';
import { runYieldWindow } from './yield-job.js';
import { tokenLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const PAYER = '99999999-9999-4999-8999-999999999999';

describe('runYieldWindow crash recovery', () => {
  let stopPg: () => Promise<void> = async () => undefined;
  let db: TestDatabase;

  beforeAll(async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) {
      const container = await testPostgres('postgres:16-alpine')
        .withDatabase('intafaced_yield_resume_test')
        .withUsername('intafaced')
        .withPassword('intafaced')
        .start();
      url = container.getConnectionUri();
      stopPg = async () => {
        await container.stop();
      };
    }
    db = await createTestDatabase({ service: 'token', url, migrations });
  }, 60_000);

  afterAll(async () => {
    await db?.drop();
    await stopPg();
  });

  it('resumes paying missed stakers when re-run after a mid-payout crash', async () => {
    const baseLedger = new MemoryLedger();
    let failSecondPayout = true;
    const flakyLedger: MemoryLedgerBook = {
      balance: (a) => baseLedger.balance(a),
      balances: (s, o) => baseLedger.balances(s, o),
      getTx: (id) => baseLedger.getTx(id),
      getTxByKey: (key) => baseLedger.getTxByKey(key),
      post: async (req: PostRequest) => {
        if (failSecondPayout && req.idempotencyKey === `reward:yield:w-crash:${USER_B}`) {
          failSecondPayout = false;
          throw new Error('simulated crash mid-payout');
        }
        return baseLedger.post(req);
      },
    };

    const token = new TokenService(db.sql, tokenLedgerOver(flakyLedger), new MemoryEventBus(), {
      assetId: 'IFC',
      emission: DEFAULT_EMISSION_PARAMS,
      buyback: DEFAULT_BUYBACK_PARAMS,
      loadParamsFromDb: false,
      feeScheduleTtlMs: 0,
      emissionEpochMs: 0,
      governanceQuorumBps: 1000,
      governanceThresholdBps: 5000,
      voteRule: 'power:0',
      voteSignatures: testVoteSignatures(),
    });

    for (const [userId, stakeId] of [
      [USER_A, '11111111-0000-4000-8000-000000000001'],
      [USER_B, '22222222-0000-4000-8000-000000000002'],
    ] as const) {
      await baseLedger.post(recipes.deposit({ userId, assetId: 'IFC', amount: amt('1000'), rail: 'test', railRef: `d-${userId}` }));
      await token.stake({ userId, amount: amt('1000'), tier: 'flex', stakeId });
    }
    await baseLedger.post(recipes.deposit({ userId: PAYER, assetId: 'IFC', amount: amt('100'), rail: 'test', railRef: 'fee-1' }));
    await baseLedger.post(
      recipes.feeCharge({ chargeId: 'c-trade', userId: PAYER, module: 'trade', mode: 'asset', assetId: 'IFC', amount: amt('100') }),
    );

    const deps = {
      yieldJobEnabled: true,
      yieldDistributionCronHours: 168,
      assetId: 'IFC',
      ledger: flakyLedger,
      distributeRevenue: (input: Parameters<typeof token.distributeRevenue>[0]) => token.distributeRevenue(input),
      claimedSources: (windowId: string) => token.claimedYieldSources(windowId),
    };

    await expect(runYieldWindow(deps, { windowId: 'w-crash' })).rejects.toThrow('simulated crash mid-payout');
    expect((await baseLedger.balance(houseFees('trade', 'IFC'))).amount).toBe(0n);
    expect((await baseLedger.balance(userAvailable(USER_A, 'IFC'))).amount).toBe(amt('50'));
    expect((await baseLedger.balance(userAvailable(USER_B, 'IFC'))).amount).toBe(0n);
    expect((await baseLedger.balance(rewardsEngine('IFC'))).amount).toBe(amt('50'));

    // Fees that land after the crash belong to the next window: the resume
    // pays from what this window claimed and leaves the new pot alone.
    await baseLedger.post(recipes.deposit({ userId: PAYER, assetId: 'IFC', amount: amt('30'), rail: 'test', railRef: 'fee-2' }));
    await baseLedger.post(
      recipes.feeCharge({ chargeId: 'c-trade-2', userId: PAYER, module: 'trade', mode: 'asset', assetId: 'IFC', amount: amt('30') }),
    );

    // Caught, so a refusal fails the expect below instead of throwing past it.
    const resumed: unknown = await runYieldWindow(deps, { windowId: 'w-crash' }).catch((error: unknown) => error);
    expect(resumed).toMatchObject({ windowId: 'w-crash', distributed: amt('50'), recipients: 1, alreadyPaid: 1 });
    expect((await baseLedger.balance(userAvailable(USER_B, 'IFC'))).amount).toBe(amt('50'));
    expect((await baseLedger.balance(rewardsEngine('IFC'))).amount).toBe(0n);
    expect((await baseLedger.balance(houseFees('trade', 'IFC'))).amount).toBe(amt('30'));
    expect(await token.claimedYieldSources('w-crash')).toEqual([{ module: 'trade', amount: amt('100') }]);

    // A third run pays nobody twice and moves nothing.
    const again = await runYieldWindow(deps, { windowId: 'w-crash' });
    expect(again).toMatchObject({ windowId: 'w-crash', distributed: 0n, recipients: 0, alreadyPaid: 2 });
    expect((await baseLedger.balance(houseFees('trade', 'IFC'))).amount).toBe(amt('30'));
  });
});
