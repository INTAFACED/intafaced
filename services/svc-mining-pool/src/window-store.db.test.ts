import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { persistBlankRewardShares, persistWindowShares, WINDOW_CONFLICT } from './window-store.js';

const migration = (name: string) => readFileSync(new URL(`../drizzle/${name}`, import.meta.url), 'utf8');
const ROUNDS = 40;
const RACERS = 6;

function databaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL required for the window store');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const ALICE = '11111111-1111-4111-8111-111111111111';

describe('window store: a new window opened by batches at once (#8910)', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase({
      service: 'mining_pool',
      url: databaseUrl(),
      migrations: [
        migration('0000_mining_pool_init.sql'),
        migration('0001_blank_reward_share.sql'),
        migration('0002_mining_reads.sql'),
        migration('0003_share_workers.sql'),
        migration('0004_pow_solo.sql'),
      ],
    });
  });

  afterAll(async () => {
    await db?.drop();
  });

  beforeEach(async () => {
    await db.truncateAll();
  });

  it('every batch for the same new window with an epoch is stored; none fails on windows_epoch_asset_uidx', async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const windowId = `win-race-${round}`;
      const results = await Promise.allSettled(
        Array.from({ length: RACERS }, (_, racer) =>
          persistWindowShares(db.sql, {
            windowId,
            epoch: round,
            assetId: 'INTA',
            reward: '10',
            feeBps: 100,
            shares: [{ shareId: `${windowId}:share-${racer}`, minerId: ALICE, weight: 1n }],
          }),
        ),
      );
      const failed = results.flatMap((r) => (r.status === 'rejected' ? [String((r.reason as Error).message ?? r.reason)] : []));
      expect(failed, `round ${round}`).toEqual([]);
    }
    const [row] = await db.sql<{ windows: string; shares: string }[]>`
      SELECT (SELECT count(*) FROM mining_pool.windows)::text AS windows, (SELECT count(*) FROM mining_pool.shares)::text AS shares
    `;
    expect(row).toEqual({ windows: String(ROUNDS), shares: String(ROUNDS * RACERS) });
  });

  it('another window holding the same epoch and asset is refused as a window conflict, and stores nothing', async () => {
    await persistBlankRewardShares(db.sql, {
      windowId: 'win-a',
      epoch: 7,
      assetId: 'INTA',
      shares: [{ shareId: 'a-1', minerId: ALICE, weight: null }],
    });
    await expect(
      persistBlankRewardShares(db.sql, {
        windowId: 'win-b',
        epoch: 7,
        assetId: 'INTA',
        shares: [{ shareId: 'b-1', minerId: ALICE, weight: null }],
      }),
    ).rejects.toThrow(WINDOW_CONFLICT);
    const windows = await db.sql<{ window_id: string }[]>`SELECT window_id FROM mining_pool.windows ORDER BY window_id`;
    expect(windows.map((w) => w.window_id)).toEqual(['win-a']);
    const shares = await db.sql<{ share_id: string }[]>`SELECT share_id FROM mining_pool.shares`;
    expect(shares.map((s) => s.share_id)).toEqual(['a-1']);
  });
});
