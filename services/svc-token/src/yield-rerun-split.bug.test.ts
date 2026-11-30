import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { MemoryLedger, houseFees, parseAmount as amt, recipes, rewardsEngine } from '@intafaced/ledger-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_BUYBACK_PARAMS } from './economics/buyback.js';
import { DEFAULT_EMISSION_PARAMS } from './economics/emission.js';
import { TokenService } from './token-service.js';
import { testVoteSignatures } from './vote-signature.testkit.js';
import { tokenLedgerOver } from './ledger-client.js';

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const USER_A = '11111111-1111-4111-8111-111111111111';
const PAYER = '99999999-9999-4999-8999-999999999999';

describe('distributeRevenue re-run with changed module split', () => {
  let stopPg: () => Promise<void> = async () => undefined;
  let db: TestDatabase;

  beforeAll(async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) {
      const container = await testPostgres('postgres:16-alpine')
        .withDatabase('intafaced_yield_split_test')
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

  it('must not sweep a different module fee pot on a re-run with the same total', async () => {
    const ledger = new MemoryLedger();
    const token = new TokenService(db.sql, tokenLedgerOver(ledger), new MemoryEventBus(), {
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

    await ledger.post(recipes.deposit({ userId: USER_A, assetId: 'IFC', amount: amt('1000'), rail: 'test', railRef: 'd1' }));
    await token.stake({ userId: USER_A, amount: amt('1000'), tier: 'flex', stakeId: '11111111-0000-4000-8000-000000000001' });

    for (const [idx, mod] of ['trade', 'pay'].entries()) {
      await ledger.post(recipes.deposit({ userId: PAYER, assetId: 'IFC', amount: amt('100'), rail: 'test', railRef: `f${idx}` }));
      await ledger.post(
        recipes.feeCharge({ chargeId: `c-${mod}`, userId: PAYER, module: mod, mode: 'asset', assetId: 'IFC', amount: amt('100') }),
      );
    }

    const first = await token.distributeRevenue({ windowId: 'w-split', sources: [{ module: 'trade', amount: amt('100') }] });
    expect(first.distributed).toBe(amt('100'));
    expect((await ledger.balance(houseFees('pay', 'IFC'))).amount).toBe(amt('100'));
    expect((await ledger.balance(rewardsEngine('IFC'))).amount).toBe(0n);

    await expect(token.distributeRevenue({ windowId: 'w-split', sources: [{ module: 'pay', amount: amt('100') }] })).rejects.toMatchObject({
      code: 'token.yield_window_mismatch',
    });

    expect((await ledger.balance(houseFees('pay', 'IFC'))).amount).toBe(amt('100'));
    expect((await ledger.balance(rewardsEngine('IFC'))).amount).toBe(0n);

    // The same window, the same split, resumes: nothing is swept or paid twice.
    const again = await token.distributeRevenue({ windowId: 'w-split', sources: [{ module: 'trade', amount: amt('100') }] });
    expect(again.distributed).toBe(0n);
    expect(again.alreadyPaid).toBe(1);
    expect((await ledger.balance(houseFees('trade', 'IFC'))).amount).toBe(0n);
    expect((await ledger.balance(houseFees('pay', 'IFC'))).amount).toBe(amt('100'));
  });
});
