import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { PARTNER_REJECT_CATEGORIES, PartnerApplicationService } from './partner-application.js';

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [ANNA, BEN, ANNA_1, ANNA_2, ANNA_3, BEN_1, OPERATOR, CARA, CARA_1, CARA_2] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

describe.skipIf(!(await postgresAvailable(URL)))('the partner portal', () => {
  let db: TestDb;
  beforeAll(async () => {
    db = await createTestDb({
      service: 'identity',
      url: URL,
      migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
    });
    const people = {
      anna: ANNA,
      ben: BEN,
      anna_1: ANNA_1,
      anna_2: ANNA_2,
      anna_3: ANNA_3,
      ben_1: BEN_1,
      operator: OPERATOR,
      cara: CARA,
      cara_1: CARA_1,
      cara_2: CARA_2,
    };
    for (const [handle, userId] of Object.entries(people)) {
      await db.sql`INSERT INTO users (id, handle, email, password_hash) VALUES (${userId}, ${handle}, ${`${handle}@example.com`}, 'x')`;
    }
    for (const [userId, referrerId] of [
      [ANNA_1, ANNA],
      [ANNA_2, ANNA_1],
      [ANNA_3, ANNA_2],
      [BEN_1, BEN],
      [CARA_1, CARA],
      [CARA_2, CARA],
    ] as const) {
      await db.sql`INSERT INTO referral_edges (user_id, referrer_id) VALUES (${userId}, ${referrerId})`;
    }
  }, 120_000);
  afterAll(async () => {
    await db.drop();
  });

  const file = async (applicationId: string, userId: string) =>
    db.sql`INSERT INTO partner_applications (id, user_id, state, qualified_count, required_count)
           VALUES (${applicationId}, ${userId}, 'submitted', 1, 1)`;

  it('shows an approved partner only the people they brought in, and nobody else anything', async () => {
    const partners = new PartnerApplicationService(db.sql, { minQualifiedInvitees: 1, reapplyDays: 30, programmeDepth: 2 });
    const refused = { code: 'partner.not_partner' };
    await expect(partners.subTree(ANNA)).rejects.toMatchObject(refused);

    await file(id(11), ANNA);
    await file(id(12), BEN);
    await expect(partners.subTree(ANNA)).rejects.toMatchObject(refused);
    await expect(partners.decide(ANNA, id(11), 'approve', 'TEST my own application')).rejects.toMatchObject({
      code: 'partner.self_decision',
    });
    await partners.decide(OPERATOR, id(11), 'approve', 'TEST approved');
    await partners.decide(OPERATOR, id(12), 'approve', 'TEST approved');

    const shown = async (userId: string) => {
      const tree = await partners.subTree(userId);
      return { people: tree.members.map((m) => `${m.level} ${m.handle}`), beyondDepth: tree.beyondDepth };
    };
    expect(await shown(ANNA)).toEqual({ people: ['1 anna_1', '2 anna_2'], beyondDepth: 1 });
    expect(await shown(BEN)).toEqual({ people: ['1 ben_1'], beyondDepth: 0 });
    // Someone who brought people in without being a partner is refused too.
    await expect(partners.subTree(ANNA_1)).rejects.toMatchObject(refused);
  });

  it('takes an application only from someone with enough verified invitees, and after a rejection only from its date on', async () => {
    const service = (minQualifiedInvitees: number | undefined) =>
      new PartnerApplicationService(db.sql, { minQualifiedInvitees, reapplyDays: 30, programmeDepth: 2 });
    const partners = service(2);
    const verify = (userId: string, status: 'approved' | 'pending') =>
      db.sql`INSERT INTO kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by)
             VALUES (${userId}, 'full', 'DE', ${status}, ${status === 'approved' ? new Date() : null}, ${status === 'approved' ? OPERATOR : null})`;
    const filed = async () => (await db.sql`SELECT state FROM partner_applications WHERE user_id = ${CARA}`).length;

    await verify(CARA_1, 'approved');
    await verify(CARA_2, 'pending');
    await expect(partners.apply(CARA)).rejects.toMatchObject({ code: 'partner.not_eligible' });
    await expect(service(undefined).apply(CARA)).rejects.toMatchObject({ code: 'partner.eligibility_unset' });
    expect(await filed()).toBe(0);

    await db.sql`UPDATE kyc_records SET status = 'approved', reviewed_at = now(), reviewed_by = ${OPERATOR} WHERE user_id = ${CARA_2}`;
    const decided = new Date();
    const day = (n: number) => new Date(decided.getTime() + n * 86_400_000);
    const first = await partners.apply(CARA);
    expect(first).toMatchObject({ state: 'submitted', qualifiedCount: 2, requiredCount: 2 });
    await partners.decide(OPERATOR, first.id, 'reject', 'TEST not yet', PARTNER_REJECT_CATEGORIES[0], decided);
    await expect(partners.apply(CARA, day(29))).rejects.toMatchObject({ code: 'partner.reapply_too_soon' });
    expect(await filed()).toBe(1);
    expect(await partners.apply(CARA, day(30))).toMatchObject({ state: 'submitted' });
  });
});
