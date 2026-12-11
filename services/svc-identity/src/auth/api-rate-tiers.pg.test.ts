/**
 * Founder-set rate-limit tiers (DV-limits-01, J-developer-18 #1 #2): a founder sets one tier the owner value names; the
 * save is one row, which is both the value in force and its one audit entry; the tiers in force are what every read and
 * every key exchange use; a blank owner value stays blank whatever was saved; a change that breaks the tiers, or a tier
 * the owner never set, is refused and writes nothing.
 */
import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { AuthService } from './auth-service.js';
import { installApiKeyRateExchange, parseRatePolicy, rateTierDesk, ratePolicyInForce, setRateTier } from './api-rate-limits.js';
import { hashToken } from './passwords.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';

// TEST values only.
const OWNER = parseRatePolicy(
  JSON.stringify({
    tiers: [
      { id: 'base', burst: 60, refillPerMinute: 1200 },
      { id: 'sandbox', burst: 30, refillPerMinute: 600 },
      { id: 'user', burst: 75, refillPerMinute: 1200 },
    ],
    grantCeilingPerMinute: 6000,
  }),
)!;
const BASE_ONLY = parseRatePolicy(
  JSON.stringify({ tiers: [{ id: 'base', burst: 60, refillPerMinute: 1200 }], grantCeilingPerMinute: 6000 }),
)!;

function testDatabaseUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
  const url = new URL(raw);
  const name = url.pathname.replace(/^\//, '').split('/')[0] ?? '';
  if (name.length > 0 && !name.endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

// Runs unconditionally: CI provides the database.
{
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: testDatabaseUrl(),
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const tokenConfig = {
    secret: 'an-identity-api-rate-tiers-test-secret-long-enough',
    issuer: 'intafaced',
    audience: 'intafaced.api',
    accessTtlSeconds: 900,
    refreshTtlSeconds: 2_592_000,
  };
  const auth = new AuthService(db.sql, bus, rank, tokenConfig, undefined, randomBytes(32).toString('base64'), undefined, undefined, 25);
  await rank.seedTiers();
  let n = 0;
  const unique = () => `rt${process.pid}${++n}`;
  const FOUNDER = '11111111-1111-4111-8111-111111111111';
  const reason = 'TEST the launch load';

  beforeEach(async () => {
    await db.truncateAll();
    await rank.seedTiers();
  });

  afterAll(async () => {
    await db.drop();
  });

  const changes = async () => (await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM api_rate_tier_changes`)[0]!.n;
  const codeOf = async (run: Promise<unknown>) => {
    try {
      await run;
    } catch (err) {
      return (err as { code?: string }).code;
    }
    return 'resolved';
  };

  describe('the tiers in force', () => {
    // Catches: the tiers in force inventing a default when the owner value is blank (floor 8: a blank owner value refuses), so the edge would meter on a guess; types allow any policy and no other test reads the tier table with a blank owner value.
    it('are the owner value until a founder saves a tier, and blank while the owner value is blank', async () => {
      expect(await ratePolicyInForce(db.sql, OWNER)).toEqual(OWNER);
      expect(await ratePolicyInForce(db.sql, null)).toBeNull();
      const desk = await rateTierDesk(db.sql, null);
      expect(desk.tiers).toEqual([]);
      expect(desk.grantCeilingPerMinute).toBeNull();
    });
  });

  describe('a founder sets a tier', () => {
    // Catches: a save that changes the tier without its audit row, or an audit row whose "before" is not the value it replaced; the row is written in SQL that types and schemas do not check, and the journey reads only one save.
    it('saves the tier with exactly one audit entry naming the founder, the value before, the value after and why', async () => {
      const desk = await setRateTier(db.sql, OWNER, {
        actorId: FOUNDER,
        input: { tierId: 'base', burst: 70, refillPerMinute: 1100, reason },
      });
      expect(desk.tiers.find((tier) => tier.id === 'base')).toEqual({ id: 'base', burst: 70, refillPerMinute: 1100 });
      // The other tiers and the ceiling are the owner value's, untouched.
      expect(desk.tiers.find((tier) => tier.id === 'sandbox')).toEqual({ id: 'sandbox', burst: 30, refillPerMinute: 600 });
      expect(desk.grantCeilingPerMinute).toBe(6000);
      expect(desk.audit).toHaveLength(1);
      expect(desk.audit[0]).toMatchObject({
        tierId: 'base',
        actorId: FOUNDER,
        burstBefore: 60,
        refillPerMinuteBefore: 1200,
        burst: 70,
        refillPerMinute: 1100,
        reason,
      });
      // Read again, as another replica would: the saved value, not the value at start.
      expect((await ratePolicyInForce(db.sql, OWNER))!.tiers.find((tier) => tier.id === 'base')).toEqual({
        id: 'base',
        burst: 70,
        refillPerMinute: 1100,
      });
      // A second save is its own entry, and its "before" is the first save.
      const again = await setRateTier(db.sql, OWNER, {
        actorId: FOUNDER,
        input: { tierId: 'base', burst: 70, refillPerMinute: 1000, reason },
      });
      expect(again.audit).toHaveLength(2);
      expect(again.audit[0]).toMatchObject({ burstBefore: 70, refillPerMinuteBefore: 1100, refillPerMinute: 1000 });
    });

    // Catches: the key exchange still handing the edge the owner value after a founder's save, so the saved tier is shown but never enforced; the exchange and the desk read the tiers through different calls, which types cannot tie together.
    it('is what a key exchange hands the edge', async () => {
      const session = await auth.register({
        handle: unique(),
        email: `${unique()}@example.com`,
        password: 'correct horse battery staple',
        region: 'DE',
      });
      const secret = `ifc_${unique()}_TEST_secret_value`;
      await db.sql`
        INSERT INTO api_keys (user_id, name, key_hash, key_prefix, scopes, mode)
        VALUES (${session.userId}, ${unique()}, ${hashToken(secret)}, ${secret.slice(0, 12)}, ${['trade:read']}, 'live')
      `;
      installApiKeyRateExchange(auth, db.sql, OWNER);
      expect((await auth.exchangeApiKey(secret)).rateLimit).toMatchObject({ tier: 'base', burst: 60, refillPerMinute: 1200 });
      await setRateTier(db.sql, OWNER, { actorId: FOUNDER, input: { tierId: 'base', burst: 50, refillPerMinute: 900, reason } });
      expect((await auth.exchangeApiKey(secret)).rateLimit).toMatchObject({ tier: 'base', burst: 50, refillPerMinute: 900 });
    });

    // Catches: a founder saving a tier the owner never set (or any tier while the owner value is blank), which would switch on metering the owner left off; the refusal is a runtime check against the owner value, beyond what the input schema knows.
    it('is refused, writing nothing, while the owner value is blank or for a tier it does not name', async () => {
      expect(
        await codeOf(setRateTier(db.sql, null, { actorId: FOUNDER, input: { tierId: 'base', burst: 1, refillPerMinute: 1, reason } })),
      ).toBe('identity.rate_limits_unset');
      expect(
        await codeOf(
          setRateTier(db.sql, BASE_ONLY, { actorId: FOUNDER, input: { tierId: 'sandbox', burst: 1, refillPerMinute: 1, reason } }),
        ),
      ).toBe('identity.rate_tier_not_set');
      expect(await changes()).toBe(0);
    });

    // Catches: a save that leaves sandbox above base, the per-user budget below a key's tier or a refill above the grant ceiling, which lets one key outspend its account; the cross-tier rule runs on the merged tiers, which no schema sees.
    it('is refused, writing nothing, when the tiers would not hold together', async () => {
      for (const input of [
        { tierId: 'sandbox' as const, burst: 61, refillPerMinute: 600 },
        { tierId: 'base' as const, burst: 80, refillPerMinute: 1200 },
        { tierId: 'user' as const, burst: 75, refillPerMinute: 1199 },
        { tierId: 'base' as const, burst: 60, refillPerMinute: 6000 },
      ]) {
        expect(await codeOf(setRateTier(db.sql, OWNER, { actorId: FOUNDER, input: { ...input, reason } })), JSON.stringify(input)).toBe(
          'identity.rate_tier_invalid',
        );
      }
      expect(await changes()).toBe(0);
      expect(await ratePolicyInForce(db.sql, OWNER)).toEqual(OWNER);
    });

    // Catches: a saved row bringing back tiers the owner has since blanked, so the edge meters calls the owner switched off; only a read after a save with a blank owner value shows it, and the cases above read one or the other.
    it('keeps a blank owner value blank whatever was saved', async () => {
      await setRateTier(db.sql, OWNER, { actorId: FOUNDER, input: { tierId: 'base', burst: 50, refillPerMinute: 900, reason } });
      expect(await ratePolicyInForce(db.sql, null)).toBeNull();
    });

    // Catches: two founders saving at once losing one audit entry or recording a stale "before" (it failed first while rows were ordered by the caller's clock); only a concurrent run against Postgres shows the lock missing.
    it('takes saves one at a time: two at once each write one entry, and the second’s "before" is the first', async () => {
      await Promise.all([
        setRateTier(db.sql, OWNER, { actorId: FOUNDER, input: { tierId: 'base', burst: 55, refillPerMinute: 1000, reason } }),
        setRateTier(db.sql, OWNER, { actorId: FOUNDER, input: { tierId: 'base', burst: 50, refillPerMinute: 900, reason } }),
      ]);
      const desk = await rateTierDesk(db.sql, OWNER);
      expect(desk.audit).toHaveLength(2);
      const [newest, oldest] = desk.audit;
      expect(oldest).toMatchObject({ burstBefore: 60, refillPerMinuteBefore: 1200 });
      expect(newest).toMatchObject({ burstBefore: oldest!.burst, refillPerMinuteBefore: oldest!.refillPerMinute });
    });
  });
}
