import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LedgerClient } from '@intafaced/ledger-client';
import type { Principal } from '@intafaced/auth';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { createEdgeContext, encodePrincipal, serviceAuthHeadersForBody, signPrincipalHeader } from '@intafaced/contracts';
import { memoryJobSource } from './job-source.js';
import { createMiningRouter } from './router.js';
import { MiningReadStore } from './reads.js';
import { handleSubmitSharePost } from './submit-share.js';

const SECRET = 'mining-reads-db-edge-secret-32chars';
const HMAC = 'mining-reads-db-hmac-secret-32chars!';
const ALICE = '11111111-1111-4111-8111-111111111111';
const migration = (name: string) => readFileSync(new URL(`../drizzle/${name}`, import.meta.url), 'utf8');

function databaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL required for mining reads');
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const edge = createEdgeContext({ secret: SECRET, serviceName: 'svc-mining-pool' });

function principal(userId: string, scopes: string[]): Principal {
  return {
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes,
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
}

function signed(userId: string, scopes: string[]) {
  const raw = encodePrincipal(principal(userId, scopes));
  return edge({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: userId,
  });
}

describe('mining pool reads', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'off');
    vi.stubEnv('APP_ENV', 'test');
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
    vi.unstubAllEnvs();
    await db?.drop();
  });

  beforeEach(async () => {
    vi.stubEnv('INTAFACED_SCREENING_FAIL_CLOSED', 'off');
    vi.stubEnv('APP_ENV', 'test');
    await db.truncateAll();
  });

  const post = (body: unknown, jobSource: ReturnType<typeof memoryJobSource> | null = null, headers?: Record<string, string>) => {
    const rawBody = Buffer.from(JSON.stringify(body));
    return handleSubmitSharePost({
      rawBody,
      sql: db.sql,
      secret: HMAC,
      headers: headers ?? serviceAuthHeadersForBody('svc-cron', HMAC, rawBody),
      jobSource,
    });
  };

  function routerFor(ledger: Pick<LedgerClient, 'getTxByKey'> | null = null, env: NodeJS.ProcessEnv = {}) {
    return createMiningRouter(new MiningReadStore(db.sql, ledger), undefined, { env });
  }

  const blankShare = (shareId: string, extra: Record<string, unknown> = {}, minerId = ALICE) => ({
    windowId: 'blank',
    assetId: 'IFC',
    shares: [{ shareId, minerId, weight: '4', ...extra }],
  });

  it('a share naming Rig-A makes one worker Rig-A; a share with no name goes to the default worker', async () => {
    expect((await post(blankShare('s-rig', { workerName: 'Rig-A' }))).status).toBe(200);
    expect((await post(blankShare('s-none'))).status).toBe(200);
    expect(await db.sql`SELECT user_id, name FROM mining_pool.workers ORDER BY name`).toEqual([
      { user_id: ALICE, name: 'Rig-A' },
      { user_id: ALICE, name: 'default' },
    ]);
    // The worker labels the rig; the share's miner stays the account the payout credits.
    expect(await db.sql`SELECT share_id, miner_id FROM mining_pool.shares ORDER BY share_id`).toEqual([
      { share_id: 's-none', miner_id: ALICE },
      { share_id: 's-rig', miner_id: ALICE },
    ]);
    const mine = await routerFor()
      .createCaller(signed(ALICE, ['ledger:read']))
      .workers.mine({ windowMinutes: 60 });
    expect(mine.workers.map((worker) => [worker.name, worker.hashrate])).toEqual(
      expect.arrayContaining([
        ['Rig-A', '4'],
        ['default', '4'],
      ]),
    );
    expect(mine.workers).toHaveLength(2);
  });
});
