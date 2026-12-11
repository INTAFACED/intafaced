import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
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
    // Synchronise both callers right after approval consumption so both enter the DB read/write together.
    // Repeat across several ranks so a non-locking read-modify-write reliably collides.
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

    // RankService cached tiers reflect the committed perks after concurrent updates.
    expect(rank.feeDiscountBpsForXp(550n)).toBe(260); // rank 1
    expect(rank.feeDiscountBpsForXp(4_500n)).toBe(280); // rank 3
  });

  it('completes on a max-one-connection pool and reloads committed perks after the transaction', async () => {
    const maxOne = postgres(db.url, {
      max: 1,
      connection: { search_path: `${db.schema},public`, statement_timeout: 5_000, idle_in_transaction_session_timeout: 5_000 },
      onnotice: () => undefined,
    });
    const separateReader = postgres(db.url, {
      max: 1,
      connection: { search_path: `${db.schema},public`, statement_timeout: 5_000 },
      onnotice: () => undefined,
    });

    try {
      const maxOneRank = new RankService(maxOne, bus);
      await maxOneRank.loadTiers();

      let observedDuringReload: { feeDiscountBps: number; p2pLimitMultiplier: number } | null = null;
      const observedReload = {
        async loadTiers() {
          // A separate connection can only see the new perks if the write transaction already committed.
          const rows = await separateReader<Array<{ perks: { feeDiscountBps: number; p2pLimitMultiplier: number } }>>`
            SELECT perks FROM rank_thresholds WHERE rank = 3
          `;
          observedDuringReload = rows[0]!.perks;
          await maxOneRank.loadTiers();
        },
      };

      const feeOut = await changeFeeTier(
        maxOne,
        { rank: 3, feeDiscountBps: 333 },
        { actorId: ACTOR, approvalId: 'appr-max1-fee', operationId: 'op-max1-fee', targetId: 'identity.change_fee_tier' },
        observedReload,
        approvals,
      );
      expect(feeOut).toEqual({ rank: 3, feeDiscountBps: 333, p2pLimitMultiplier: 2 });
      expect(observedDuringReload).toMatchObject({ feeDiscountBps: 333, p2pLimitMultiplier: 2 });
      expect(maxOneRank.feeDiscountBpsForXp(4_500n)).toBe(333);

      const limOut = await changeLimit(
        maxOne,
        { rank: 3, p2pLimitMultiplier: 9 },
        { actorId: ACTOR, approvalId: 'appr-max1-lim', operationId: 'op-max1-lim', targetId: 'identity.change_limit' },
        observedReload,
        approvals,
      );
      expect(limOut).toEqual({ rank: 3, feeDiscountBps: 333, p2pLimitMultiplier: 9 });
      expect(observedDuringReload).toMatchObject({ feeDiscountBps: 333, p2pLimitMultiplier: 9 });
    } finally {
      await Promise.all([maxOne.end({ timeout: 5 }), separateReader.end({ timeout: 5 })]);
    }
  });
});
