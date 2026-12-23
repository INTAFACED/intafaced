import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { ActionApprovalService } from '../auth/action-approval-service.js';
import { SqlActionApprovalStore } from '../auth/action-approval-store.js';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ReferralRebindService } from './referral-rebind.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// Olga is an operator who was herself brought in by Anna; the two others are operators with no part in it.
const [ANNA, BEN, OLGA, PAVEL, QUINN] = [1, 2, 3, 4, 5].map(id) as [string, string, string, string, string];

// Whoever stands as someone's referrer earns commission on their fees, so moving it takes a second person.
describe.skipIf(!(await postgresAvailable(URL)))('a change of referrer', () => {
  let db: TestDb;
  let rebind: ReferralRebindService;
  beforeAll(async () => {
    db = await createTestDb({
      service: 'identity',
      url: URL,
      migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
    });
    for (const [handle, userId] of Object.entries({ anna: ANNA, ben: BEN, olga: OLGA, pavel: PAVEL, quinn: QUINN })) {
      await db.sql`INSERT INTO users (id, handle, email, password_hash) VALUES (${userId}, ${handle}, ${`${handle}@example.com`}, 'x')`;
    }
    const approvals = new ActionApprovalService(new SqlActionApprovalStore(db.sql), { ttlSeconds: 600 });
    rebind = new ReferralRebindService(db.sql, approvals, { attachWindowSeconds: undefined });
  }, 120_000);
  beforeEach(async () => {
    await db.sql`DELETE FROM referral_edges`;
    await db.sql`INSERT INTO referral_edges (user_id, referrer_id) VALUES (${OLGA}, ${ANNA})`;
  });
  afterAll(async () => {
    await db.drop();
  });

  const referrer = async () =>
    (await db.sql<Array<{ referrer_id: string }>>`SELECT referrer_id FROM referral_edges WHERE user_id = ${OLGA}`)[0]?.referrer_id;

  it('is never approved by the person it is for, nor by a referrer named in it', async () => {
    const asked = await rebind.request(OLGA, BEN, 'TEST Ben brought me in');
    await expect(rebind.decide(OLGA, asked.id, 'approve', 'TEST my own change')).rejects.toMatchObject({
      code: 'action_approval.same_person',
    });
    for (const named of [ANNA, BEN]) {
      await expect(rebind.decide(named, asked.id, 'approve', 'TEST I gain by it')).rejects.toMatchObject({
        code: 'referral.rebind_interested',
      });
    }
    expect(await referrer()).toBe(ANNA);
    expect(await rebind.queue(10)).toMatchObject([{ id: asked.id, state: 'under_review' }]);

    const approved = await rebind.decide(PAVEL, asked.id, 'approve', 'TEST checked');
    expect(approved).toMatchObject({ state: 'approved', decidedBy: PAVEL });
    expect(await referrer()).toBe(BEN);

    // The same approval cannot move them a second time.
    await db.sql`UPDATE referral_edges SET referrer_id = ${ANNA} WHERE user_id = ${OLGA}`;
    expect(await rebind.decide(QUINN, asked.id, 'approve', 'TEST once more')).toEqual(approved);
    expect(await referrer()).toBe(ANNA);
  });

  it('gives a person without a referrer the one they named, not the operator who approved it', async () => {
    const asked = await rebind.request(QUINN, BEN, 'TEST Ben brought me in');
    await rebind.decide(PAVEL, asked.id, 'approve', 'TEST checked');
    expect(await db.sql`SELECT user_id, referrer_id FROM referral_edges ORDER BY user_id`).toEqual([
      { user_id: OLGA, referrer_id: ANNA },
      { user_id: QUINN, referrer_id: BEN },
    ]);
  });

  it('moves nobody once it was refused, or once their referrer changed in the meantime', async () => {
    const refused = await rebind.request(OLGA, BEN, 'TEST first try');
    await rebind.decide(PAVEL, refused.id, 'reject', 'TEST no proof');
    await expect(rebind.decide(QUINN, refused.id, 'approve', 'TEST after a refusal')).rejects.toMatchObject({
      code: 'referral.rebind_not_open',
    });
    expect(await referrer()).toBe(ANNA);

    const stale = await rebind.request(OLGA, BEN, 'TEST second try');
    await db.sql`UPDATE referral_edges SET referrer_id = ${QUINN} WHERE user_id = ${OLGA}`;
    await expect(rebind.decide(PAVEL, stale.id, 'approve', 'TEST too late')).rejects.toMatchObject({ code: 'referral.rebind_stale' });
    expect(await referrer()).toBe(QUINN);
  });
});
