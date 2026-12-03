import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryEventBus, MemorySeenStore, idempotent } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from '../auth/auth-service.js';
import { RankService } from './rank-service.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };

if (!(await postgresAvailable(URL))) throw new Error('postgres unavailable');

const db: TestDb = await createTestDb({
  service: 'identity_rank_events',
  url: URL,
  migrations: migrations.map((b) => (s: string) => rewriteSchemaSql(b, 'identity', s)),
});

const bus = new MemoryEventBus('svc-identity');
const rank = new RankService(db.sql, bus);
const auth = new AuthService(db.sql, bus, rank, tokenConfig, webauthnConfig, randomBytes(32).toString('base64'), undefined, undefined, 25);
await rank.seedTiers();

let counter = 0;
const register = () => {
  const handle = `rk${process.pid}${++counter}`;
  return auth.register({
    handle,
    email: `${handle}@example.com`,
    password: 'correct horse battery staple',
    region: 'DE',
  });
};

beforeEach(async () => {
  await db.truncateAll();
  await rank.seedTiers();
  bus.reset();
});

afterAll(async () => {
  await db.drop();
});

describe('rank concurrency and lifecycle announcements (#4546)', () => {
  it('simultaneous first XP awards retain both deltas and idempotency events while duplicate delivery applies once', async () => {
    const user = await register();
    await db.sql`DELETE FROM xp_events WHERE user_id = ${user.userId}`;
    await db.sql`DELETE FROM rank_state WHERE user_id = ${user.userId}`;

    const firstKey = `first:${user.userId}:a`;
    const secondKey = `first:${user.userId}:b`;

    const results = await Promise.all([
      rank.awardXp({
        userId: user.userId,
        sourceModule: 'trade',
        action: 'trade.order.filled',
        xpDelta: 120,
        idempotencyKey: firstKey,
      }),
      rank.awardXp({
        userId: user.userId,
        sourceModule: 'p2p',
        action: 'p2p.trade.completed',
        xpDelta: 80,
        idempotencyKey: secondKey,
      }),
      rank.awardXp({
        userId: user.userId,
        sourceModule: 'trade',
        action: 'trade.order.filled',
        xpDelta: 120,
        idempotencyKey: firstKey,
      }),
    ]);

    expect(results.filter((r) => r.applied)).toHaveLength(2);
    expect(results.filter((r) => !r.applied)).toHaveLength(1);

    const snapshot = await rank.get(user.userId);
    expect(snapshot.xp).toBe(200n);
    expect(snapshot.seasonXp).toBe(200n);

    const events = await db.sql<Array<{ idempotency_key: string; xp_delta: string }>>`
      SELECT idempotency_key, xp_delta FROM xp_events WHERE user_id = ${user.userId} ORDER BY idempotency_key ASC
    `;
    expect(events).toEqual([
      { idempotency_key: firstKey, xp_delta: '120' },
      { idempotency_key: secondKey, xp_delta: '80' },
    ]);
  });

  it('distinct actual rank transitions retain distinct event keys even when revisiting the same rank and XP', async () => {
    const user = await register(); // starts at 50 XP, rank 0
    bus.reset();

    const received: Array<{ rank: number; previousRank: number; xp: string; key: string }> = [];
    const seen = new MemorySeenStore();
    const sub = await bus.subscribe(
      'rankUpdated',
      idempotent(
        (payload, envelope) => {
          received.push({
            rank: payload.rank,
            previousRank: payload.previousRank,
            xp: payload.xp,
            key: envelope.idempotencyKey,
          });
        },
        seen,
        'rank-consumer-test',
      ),
      { durable: 'test-rank-distinct-transitions' },
    );

    try {
      await rank.awardXp({
        userId: user.userId,
        sourceModule: 'academy',
        action: 'academy.certification.earned',
        xpDelta: 500,
        idempotencyKey: `promote-1:${user.userId}`,
      });
      await rank.awardXp({
        userId: user.userId,
        sourceModule: 'academy',
        action: 'academy.certification.revoked',
        xpDelta: -500,
        idempotencyKey: `demote-1:${user.userId}`,
      });
      await rank.awardXp({
        userId: user.userId,
        sourceModule: 'academy',
        action: 'academy.certification.earned',
        xpDelta: 500,
        idempotencyKey: `promote-2:${user.userId}`,
      });

      const emitted = bus.emitted('rankUpdated');
      expect(emitted).toHaveLength(3);
      const keys = emitted.map((e) => e.idempotencyKey);
      expect(new Set(keys).size).toBe(3);

      // Idempotent consumer must receive all three distinct transitions, including the second 0 -> 1 at 550 XP.
      expect(received.map((r) => ({ rank: r.rank, previousRank: r.previousRank, xp: r.xp }))).toEqual([
        { rank: 1, previousRank: 0, xp: '550' },
        { rank: 0, previousRank: 1, xp: '50' },
        { rank: 1, previousRank: 0, xp: '550' },
      ]);
    } finally {
      await sub.unsubscribe();
    }
  });

  it('does not announce rankUpdated when the award transaction fails at commit', async () => {
    const user = await register(); // starts at 50 XP, rank 0
    bus.reset();

    await db.sql.unsafe(`
      CREATE OR REPLACE FUNCTION fail_rank_commit() RETURNS trigger AS $$
      BEGIN
        IF NEW.rank >= 1 THEN
          RAISE EXCEPTION 'simulated commit failure on rank_state';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql;

      CREATE CONSTRAINT TRIGGER trg_fail_rank_commit
        AFTER INSERT OR UPDATE ON rank_state
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW
        EXECUTE FUNCTION fail_rank_commit();
    `);

    try {
      await expect(
        rank.awardXp({
          userId: user.userId,
          sourceModule: 'academy',
          action: 'academy.certification.earned',
          xpDelta: 500,
          idempotencyKey: `commit-fail:${user.userId}`,
        }),
      ).rejects.toThrow(/simulated commit failure/);

      expect(bus.emitted('rankUpdated')).toHaveLength(0);
      expect((await rank.get(user.userId)).rank).toBe(0);
      expect((await rank.get(user.userId)).xp).toBe(50n);
    } finally {
      await db.sql.unsafe(`
        DROP TRIGGER IF EXISTS trg_fail_rank_commit ON rank_state;
        DROP FUNCTION IF EXISTS fail_rank_commit();
      `);
    }
  });

  it('publishes rankUpdated only after commit so subscribers read committed rank state', async () => {
    const user = await register(); // starts at 50 XP, rank 0
    bus.reset();

    let observedInSubscriber: { rank: number; xp: bigint } | null = null;
    const sub = await bus.subscribe(
      'rankUpdated',
      async (payload) => {
        const snap = await rank.get(payload.userId);
        observedInSubscriber = { rank: snap.rank, xp: snap.xp };
      },
      { durable: 'test-rank-post-commit-read' },
    );

    try {
      await rank.awardXp({
        userId: user.userId,
        sourceModule: 'academy',
        action: 'academy.certification.earned',
        xpDelta: 500,
        idempotencyKey: `post-commit:${user.userId}`,
      });

      expect(observedInSubscriber).toEqual({ rank: 1, xp: 550n });
    } finally {
      await sub.unsubscribe();
    }
  });
});
