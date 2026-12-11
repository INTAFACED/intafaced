import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { BlueprintProfile } from '@intafaced/contracts';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { UnconfiguredCardRenderer } from './card/card-renderer.js';
import { BlueprintService } from './blueprint-service.js';
import { MockNeuralEngine } from './engine/mock-engine.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const OWNER = '11111111-1111-4111-8111-111111111111';
const VIEWER = '22222222-2222-4222-8222-222222222222';
const STRANGER = '44444444-4444-4444-8444-444444444444';
const CREW = '55555555-5555-4555-8555-555555555555';

const profile: BlueprintProfile = {
  decisionStyle: 'analytical',
  riskTemperament: 'measured',
  energyRhythm: 'steady',
  learningMode: 'systematic',
  crewRole: 'anchor',
  curriculumPath: 'foundations',
  toneRegister: 'direct',
  guardrails: { maxLeverage: 1, dailyLossPromptPct: 5, confirmBeforeMarketOrder: true, copyTradingVisible: false },
};

const raw = process.env.TEST_DATABASE_URL;
const available = raw ? await postgresAvailable(raw) : await postgresAvailable();

if (!available) {
} else {
  const db: TestDatabase = await createTestDatabase({ service: 'blueprint', ...(raw ? { url: raw } : {}), migrations });

  const service = (limits: { sharesPerOwner?: number; opensListLimit?: number } = { sharesPerOwner: 2, opensListLimit: 20 }) =>
    new BlueprintService(db.sql, new MockNeuralEngine(), new MemoryEventBus('svc-blueprint'), new UnconfiguredCardRenderer(), {
      crewCapacity: 4,
      mentorShortlistSize: 3,
      season: 1,
      ...limits,
    });

  async function seed(visibility: 'private' | 'crew' | 'public', userId = OWNER): Promise<void> {
    await db.sql`
      INSERT INTO blueprint.blueprints (user_id, engine_version, profile, visibility)
      VALUES (${userId}, 'test', ${db.sql.json(profile)}, ${visibility})
    `;
  }

  async function sameCrew(userIds: readonly string[]): Promise<void> {
    await db.sql`
      INSERT INTO blueprint.crews (id, name, season, capacity) VALUES (${CREW}, 'TEST crew', 1, 6)
    `;
    for (const userId of userIds) {
      await db.sql`
        INSERT INTO blueprint.crew_members (crew_id, user_id, role) VALUES (${CREW}, ${userId}, 'anchor')
      `;
    }
  }

  afterAll(async () => {
    await db.drop();
  });

  beforeEach(async () => {
    await db.truncateAll();
  });

  describe('card shares (MC-blueprint-01)', () => {



    it('revoke is idempotent and the next read, including one already waiting, is not found', async () => {
      await seed('public');
      const blueprint = service();
      const share = await blueprint.createShare({ userId: OWNER, size: 'portrait' });
      await blueprint.cardFor({ viewerId: VIEWER, shareId: share.id, size: 'portrait' });

      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let locked: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const holder = db.sql.begin(async (tx) => {
        await tx`SELECT id FROM blueprint.card_shares WHERE id = ${share.id} FOR UPDATE`;
        locked();
        await gate;
      });
      await held;

      const revoking = blueprint.revokeShare({ userId: OWNER, shareId: share.id });
      const probe = postgres(db.url, { max: 1, onnotice: () => undefined });
      const blockedOnTheRow = async (backends: number): Promise<boolean> => {
        const deadline = Date.now() + 3_000;
        while (Date.now() < deadline) {
          const rows = await probe<Array<{ n: number }>>`
            SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock'
               AND query ILIKE '%card_shares%' AND pid <> pg_backend_pid()
          `;
          if ((rows[0]?.n ?? 0) >= backends) return true;
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return false;
      };
      expect(await blockedOnTheRow(1)).toBe(true);

      const reading = blueprint.cardFor({ viewerId: STRANGER, shareId: share.id, size: 'portrait' });
      expect(await blockedOnTheRow(2)).toBe(true);
      release();
      await holder;
      const revoked = await revoking;
      await expect(reading).rejects.toMatchObject({ code: 'blueprint.not_found' });
      expect(await blueprint.revokeShare({ userId: OWNER, shareId: share.id })).toMatchObject({
        state: 'revoked',
        revokedAt: revoked.revokedAt,
      });
      const opens = await db.sql<Array<{ open_count: number }>>`
        SELECT open_count FROM blueprint.card_opens WHERE share_id = ${share.id}
      `;
      expect(opens).toEqual([{ open_count: 1 }]);
      await probe.end({ timeout: 1 });
    });






  });
}
