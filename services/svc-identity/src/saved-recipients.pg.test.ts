import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryEventBus } from '@intafaced/events';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from './fixture-truncate.testkit.js';
import { AuthService } from './auth/auth-service.js';
import { RankService } from './rank/rank-service.js';
import { SavedRecipientService } from './saved-recipients.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));
const tokenConfig = {
  secret: 'an-identity-saved-recipients-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('saved recipients (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity_saved_recipients',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const auth = new AuthService(db.sql, bus, new RankService(db.sql, bus), tokenConfig);
  const saved = new SavedRecipientService(db.sql);

  afterAll(async () => {
    await db.drop();
  });

  async function signUp(handle: string) {
    const { userId } = await auth.register({
      handle,
      email: `${handle}@example.com`,
      password: 'correct horse battery staple',
      region: 'DE',
    });
    await db.sql`UPDATE users SET handle_discoverable = true WHERE id = ${userId}`;
    return userId;
  }

  // Catches: one person's list of the people they pay shown to somebody else, or changed by them.
  it('shows, answers for and takes off only the saved recipients of the person who asks', async () => {
    const [mia, ben, nobody] = [await signUp('sr_mia'), await signUp('sr_ben'), await signUp('sr_nobody')];
    await signUp('sr_landlord');
    await signUp('sr_sister');
    const labels = async (owner: string) => (await saved.list(owner, 10)).map(({ handle, label }) => `${handle}: ${label}`);

    // The same key on purpose: it is a person's own, too.
    await saved.add(mia, 'sr_landlord', 'Rent', 'the-same-key');
    await saved.add(ben, 'sr_sister', 'Family', 'the-same-key');
    expect([await labels(mia), await labels(ben), await labels(nobody)]).toEqual([['sr_landlord: Rent'], ['sr_sister: Family'], []]);

    expect(await saved.remove(ben, 'sr_landlord', 'take-off-key')).toMatchObject({ removed: false });
    expect(await labels(mia)).toEqual(['sr_landlord: Rent']);
    expect(await saved.remove(mia, 'sr_landlord', 'take-off-key')).toMatchObject({ removed: true });
    expect([await labels(mia), await labels(ben)]).toEqual([[], ['sr_sister: Family']]);
  });
}
