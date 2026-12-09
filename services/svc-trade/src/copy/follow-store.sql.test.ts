import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { SqlCopyFollowStore, type StoredPlacedMirror } from './follow-store.js';
import { SqlMirrorEventLog } from './mirror-events.js';
import { truncateTradeExceptOrderEvents } from '../orders/order-events.js';
import type { CopyFollow } from './follows.js';

/**
 * SQL unique fill_id is the crash-safe once-key. Memory exclusive never
 * survives process death; these tests hit the real index.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run `createTestDatabase`, not shared table mutations).
 * Local without that env starts Testcontainers `postgres:16-alpine`. Docker/PG
 * down is a failed suite, not a green skip.
 *
 * R-copy closed all regions on main — this file does not recut copy geo.
 */

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const FOLLOWER = '00000000-0000-4000-8000-000000000001';
const LEADER = '00000000-0000-4000-8000-000000000002';
const LEADER_B = '00000000-0000-4000-8000-000000000003';
const FOLLOW_A = 'aaaa1111-1111-4111-8111-111111111111';
const FOLLOW_B = 'bbbb2222-2222-4222-8222-222222222222';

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
      `H8a: follow-store unique fill_id is PG-hard (no skip-green). ` +
        `TEST_DATABASE_URL unset and Testcontainers could not start ${H8A_IMAGE}: ${msg}`,
    );
  }
}

function follow(followId: string, leaderId: string): CopyFollow {
  return {
    followId,
    followerId: FOLLOWER,
    leaderId,
    envelope: {
      permittedMarkets: ['BTC-USDT'],
      maxNotionalPerOrder: parseAmount('100'),
      maxAggregateExposure: parseAmount('1000'),
      expiresAt: new Date('2099-12-01T00:00:00.000Z'),
    },
    region: 'SG',
    createdAt: new Date('2026-08-14T00:00:00.000Z'),
    feeShareKilled: false,
  };
}

function placedMirror(followId: string, fillId: string): StoredPlacedMirror {
  return {
    followId,
    fillId,
    orderId: 'order-sql-place-1',
    clientOrderId: 'client-order-sql-1',
    price: parseAmount('5000'),
  };
}

describe('SqlCopyFollowStore fee-share claim-before-post', () => {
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

  beforeEach(async () => {
    await truncateTradeExceptOrderEvents(db!.sql);
  });

  describe('a copy refused at placing gives its plan back (#12985)', () => {
    const claim = (store: SqlCopyFollowStore, followId: string, fillId: string, notional: string) =>
      store.claimMirrorFill({
        followId,
        fillId,
        maxAggregate: parseAmount('1000'),
        plan: {
          fillId,
          followId,
          followerId: FOLLOWER,
          leaderId: LEADER,
          marketId: 'BTC-USDT',
          side: 'buy',
          qty: parseAmount('0.001'),
          notional: parseAmount(notional),
        },
      });

    it('gives back a refused plan once, and never a placed one', async () => {
      const store = new SqlCopyFollowStore(db!.sql);
      await store.saveFollow(follow(FOLLOW_A, LEADER));
      await claim(store, FOLLOW_A, 'f-refused', '20');
      await claim(store, FOLLOW_A, 'f-placed', '15');
      await store.runPlaceMirrorOnce(FOLLOW_A, 'f-placed', async () => placedMirror(FOLLOW_A, 'f-placed'));
      expect(await store.getExposure(FOLLOW_A)).toBe(parseAmount('35'));

      // Under the follow's lock, as the copy driver calls it: the plan goes, and exposure falls by its notional.
      expect(await store.runFollowExclusive(FOLLOW_A, (locked) => locked.releaseRefusedMirror(FOLLOW_A, 'f-refused'))).toBe(
        parseAmount('20'),
      );
      expect(await store.getMirroredFill(FOLLOW_A, 'f-refused')).toBeNull();
      expect(await store.getExposure(FOLLOW_A)).toBe(parseAmount('15'));
      expect(await store.sumCopiedBuys(FOLLOW_A, {})).toBe(parseAmount('15'));

      // Again, after a crash: nothing more is given back.
      expect(await store.releaseRefusedMirror(FOLLOW_A, 'f-refused')).toBe(0n);
      expect(await store.getExposure(FOLLOW_A)).toBe(parseAmount('15'));

      // A plan whose copy was placed holds an order: it stays, and so does its exposure.
      expect(await store.releaseRefusedMirror(FOLLOW_A, 'f-placed')).toBe(0n);
      expect(await store.getMirroredFill(FOLLOW_A, 'f-placed')).not.toBeNull();
      expect(await store.getExposure(FOLLOW_A)).toBe(parseAmount('15'));
    });

    it('the migration gives back the stored plans of skipped, unplaced copies and nothing else', async () => {
      const store = new SqlCopyFollowStore(db!.sql);
      const events = new SqlMirrorEventLog(db!.sql);
      await store.saveFollow(follow(FOLLOW_A, LEADER));
      await store.saveFollow(follow(FOLLOW_B, LEADER_B));
      const at = new Date('2026-12-04T00:00:00.000Z');
      // FOLLOW_A: one refused plan with its skip row, one placed copy (with a skip row too), one plain plan.
      await claim(store, FOLLOW_A, 'm-refused', '20');
      await claim(store, FOLLOW_A, 'm-placed', '15');
      await claim(store, FOLLOW_A, 'm-plain', '5');
      await store.runPlaceMirrorOnce(FOLLOW_A, 'm-placed', async () => placedMirror(FOLLOW_A, 'm-placed'));
      await events.append({ followId: FOLLOW_A, leaderFillId: 'm-refused', kind: 'skipped', code: 'refused', at });
      await events.append({ followId: FOLLOW_A, leaderFillId: 'm-placed', kind: 'skipped', code: 'refused', at });
      // FOLLOW_B: a plan with no skip row.
      await claim(store, FOLLOW_B, 'm-refused', '30');

      const file = readdirSync(drizzle).find((f) => f.endsWith('_copy_release_refused_plans.sql'));
      await db!.sql.unsafe(readFileSync(join(drizzle, file!), 'utf8'));

      expect(await store.getMirroredFill(FOLLOW_A, 'm-refused')).toBeNull();
      expect(await store.getMirroredFill(FOLLOW_A, 'm-placed')).not.toBeNull();
      expect(await store.getMirroredFill(FOLLOW_A, 'm-plain')).not.toBeNull();
      expect(await store.getExposure(FOLLOW_A)).toBe(parseAmount('20'));
      expect(await store.getMirroredFill(FOLLOW_B, 'm-refused')).not.toBeNull();
      expect(await store.getExposure(FOLLOW_B)).toBe(parseAmount('30'));
      // The skip rows stay, so those fills stay skipped.
      expect(await events.findSkip(FOLLOW_A, 'm-refused')).toMatchObject({ code: 'refused' });
    });
  });
});
