import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { judgeNeeds, type QuotaGate } from '../quota/quota.js';
import { openRunRepository } from './open.js';

const USER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const DRIZZLE = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(DRIZZLE)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(DRIZZLE, f), 'utf8'));

const oneAtATime: QuotaGate = {
  lock: async () => undefined,
  check: async (_db, _accountId, needs) =>
    judgeNeeds({ name: 'TEST plan', source: 'default' }, (resource) => (resource === 'concurrent_runs' ? 1n : 1_000_000n), needs),
};

const run = (idempotencyKey: string) =>
  ({ userId: USER, idempotencyKey, kind: 'backtest', strategyId: 'strategy-x', strategyVersion: 1 }) as const;

describe('a run cut off by a stopped process', () => {
  let db: TestDatabase | undefined;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'quant', url: process.env.TEST_DATABASE_URL, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  // Catches: a run left open by a stopped process counting as running for good, so its owner can start no other; only two connections to a real database show a hold going with its process.
  it('is ended as interrupted, freeing its place and its key, while a live run and a paper run stay open', async () => {
    const env = { DATABASE_URL: db!.url, DATABASE_POOL_MAX: '2' };
    const stopped = openRunRepository(env, oneAtATime);
    const live = openRunRepository(env, oneAtATime);
    const unlimited = openRunRepository(env);
    const next = live.repository;
    try {
      const cutOff = await stopped.repository.begin(run('cut-off'));
      await expect(next.begin(run('next'))).rejects.toThrow(/quant\.quota_exceeded/);
      expect(await next.get({ userId: USER, id: cutOff.id })).toMatchObject({ finished: null, outcome: null });

      await stopped.close();
      const admitted: unknown = await vi.waitFor(() => next.begin(run('next')), { timeout: 5_000 }).catch((refused: unknown) => refused);
      expect(admitted).toMatchObject({ finished: null });
      const started = await next.begin(run('next'));
      expect(await next.get({ userId: USER, id: cutOff.id })).toMatchObject({ finished: expect.any(String), outcome: 'interrupted' });

      await next.finish({ id: started.id, userId: USER, outcome: 'ok', stored: { detail: null, response: { n: 1 } } });
      const again = await next.begin(run('cut-off'));
      expect(again.id).not.toBe(cutOff.id);
      expect(again.finished).toBeNull();

      const paper = await unlimited.repository.begin({
        ...run('paper'),
        kind: 'paper',
        paper: { cash: '100', holdings: [], feed: 'own_venue', feeRole: 'taker', slippageBps: '0', delayBars: 0 },
      });
      await unlimited.repository.begin(run('last'));
      expect(await next.get({ userId: USER, id: again.id })).toMatchObject({ finished: null });
      expect(await next.get({ userId: USER, id: paper.id })).toMatchObject({ finished: null });
    } finally {
      await live.close();
      await unlimited.close();
    }
  });
});
