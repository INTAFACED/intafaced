import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import { SqlLiveRunStore } from './sql-store.js';
import { type LiveRunRecord } from './store.js';

/**
 * The live run's rows on Postgres (J-algo-dev-07): an order takes the run's next number under its row lock, two orders
 * at once with the same number admit one, a key again answers the order already written, and a run moves only from the
 * states it is asked to move from.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset. The live run Postgres test does not start Docker.');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const USER = '11111111-1111-4111-8111-1111111111b7';
const RUN = 'a7000000-0000-4000-8000-0000000000b7';

const run = (): LiveRunRecord => ({
  userId: USER,
  runId: RUN,
  strategyId: 'trend',
  strategyVersion: 1,
  strategyName: 'TEST trend',
  venueId: 'test-venue',
  region: 'DE',
  owner: '0x00000000000000000000000000000000000000a1',
  subAccount: '0x00000000000000000000000000000000000000a2',
  agentAddress: '0x00000000000000000000000000000000000000a3',
  asset: 'USDC',
  cap: parseAmount('2000'),
  plan: [{ side: 'buy', symbol: 'BTC-PERP', qty: parseAmount('0.01') }],
  restartAttempts: 1,
  statePolicy: 'keep',
  liveControl: true,
  state: 'running',
  endReason: null,
  permission: 'active',
  restarts: 0,
  nextSeq: 1,
  strategyState: { ticks: 0 },
  heartbeatAt: new Date(),
  createdAt: new Date(),
  startedAt: new Date(),
  stoppedAt: null,
  stopSeq: null,
});

describe('the live run store on Postgres', () => {
  let db: TestDatabase | undefined;
  let store: SqlLiveRunStore;

  beforeAll(async () => {
    db = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
    store = new SqlLiveRunStore(db.sql);
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  }, 30_000);

  it('the same start sent many times at once stores one run and every call gets it back (#8880)', async () => {
    for (let round = 0; round < 25; round++) {
      const r = {
        ...run(),
        runId: `a7000000-0000-4000-8000-${String(round).padStart(12, '0')}`,
        agentAddress: `0x${String(round + 1).padStart(40, '0')}`,
      };
      const all = await Promise.allSettled(Array.from({ length: 8 }, () => store.insertOnce(r)));
      const refused = all.filter((x) => x.status === 'rejected').map((x) => String((x as PromiseRejectedResult).reason));
      expect(refused).toEqual([]);
      for (const x of all) expect((x as PromiseFulfilledResult<LiveRunRecord>).value).toMatchObject({ runId: r.runId });
      await store.move(USER, r.runId, ['running'], { state: 'stopped', endReason: 'user_stop', stoppedAt: new Date() });
    }
    const other = { ...run(), runId: 'a7000000-0000-4000-8000-0000000000ff', agentAddress: `0x${'1'.padStart(40, '0')}` };
    await expect(store.insertOnce(other)).rejects.toThrow(/was not stored/);
    expect(await store.find(USER, other.runId)).toBeNull();
  });
});
