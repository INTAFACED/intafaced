import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import type { ActionApprovalService } from '../auth/action-approval-service.js';
import { stubActionApprovals } from '../auth/privileged-dual-control.js';
import { changeFeeTier, changeLimit } from './limit-fee-tier.js';
import { RankService } from './rank-service.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');

const db: TestDb = await createTestDb({
  service: 'identity_limit_fee_tier',
  url: URL,
  migrations: migrations.map((b) => (s: string) => rewriteSchemaSql(b, 'identity', s)),
});

const bus = new MemoryEventBus('svc-identity');
const rank = new RankService(db.sql, bus);
await rank.seedTiers();

const ACTOR = '11111111-1111-4111-8111-111111111111';
const CONFIRM = '22222222-2222-4222-8222-222222222222';
const approvals = stubActionApprovals(CONFIRM);

beforeEach(async () => {
  await db.truncateAll();
  await rank.seedTiers();
});

afterAll(async () => {
  await db.drop();
});

describe('limit / fee-tier concurrency and post-commit reload (#4546)', () => {
  it('concurrent fee and limit changes preserve both fields and reload committed perks', async () => {
    const ranks = [1, 2, 3, 4, 5];
    for (const r of ranks) {
      let arrived = 0;
      let releaseRound!: () => void;
      const roundGate = new Promise<void>((resolve) => {
        releaseRound = resolve;
      });
      const roundApprovals: Pick<ActionApprovalService, 'consume'> = {
        async consume(service, input) {
          const res = await approvals.consume(service, input);
          arrived += 1;
          if (arrived === 2) releaseRound();
          await roundGate;
          return res;
        },
      };

      const nextBps = 250 + r * 10;
      const nextMultiplier = 5 + r;

      await Promise.all([
        changeFeeTier(
          db.sql,
          { rank: r, feeDiscountBps: nextBps },
          { actorId: ACTOR, approvalId: `appr-fee-${r}`, operationId: `op-fee-${r}`, targetId: 'identity.change_fee_tier' },
          rank,
          roundApprovals,
        ),
        changeLimit(
          db.sql,
          { rank: r, p2pLimitMultiplier: nextMultiplier },
          { actorId: ACTOR, approvalId: `appr-lim-${r}`, operationId: `op-lim-${r}`, targetId: 'identity.change_limit' },
          rank,
          roundApprovals,
        ),
      ]);

      const stored = (
        await db.sql<Array<{ perks: { feeDiscountBps: number; p2pLimitMultiplier: number } }>>`
          SELECT perks FROM rank_thresholds WHERE rank = ${r}
        `
      )[0]!;
      expect(stored.perks.feeDiscountBps).toBe(nextBps);
      expect(stored.perks.p2pLimitMultiplier).toBe(nextMultiplier);
    }

    expect(rank.feeDiscountBpsForXp(550n)).toBe(260);
    expect(rank.feeDiscountBpsForXp(4_500n)).toBe(280);
  });
});
