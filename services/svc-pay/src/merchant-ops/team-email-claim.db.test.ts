import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claimEmailTeamInvites } from './team-email-claim.js';
import { MerchantOpsError } from './errors.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_team_email_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const id = () => randomUUID();
const TTL = 86_400_000;

describe('a person claims the business invitations sent to their email', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let sql!: TestDatabase['sql'];

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
    sql = db.sql;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  });

  const business = async () => (await sql<Array<{ id: string }>>`INSERT INTO pay.merchants (user_id) VALUES (${id()}) RETURNING id`)[0]!.id;
  const member = async (merchantId: string, userId: string, status = 'invited') =>
    (
      await sql<Array<{ id: string }>>`
        INSERT INTO pay.merchant_team_members (merchant_id, user_id, role, status, invited_by, activated_at, removed_at)
        VALUES (${merchantId}, ${userId}, 'viewer', ${status}, 'owner', ${status === 'active' ? sql`now()` : null}, ${status === 'removed' ? sql`now()` : null})
        RETURNING id`
    )[0]!.id;
  const row = async (memberId: string) =>
    (
      await sql<Array<{ user_id: string; status: string }>>`SELECT user_id, status FROM pay.merchant_team_members WHERE id = ${memberId}`
    )[0];

  it('binds a pending invitation to the person and leaves it invited, whatever case the email has', async () => {
    const invited = await member(await business(), 'email:join@example.com');
    const person = id();
    expect(await claimEmailTeamInvites(sql, { userId: person, email: 'Join@Example.com' }, TTL)).toEqual({ claimed: 1, accepted: 0 });
    expect(await row(invited)).toMatchObject({ user_id: person, status: 'invited' });
    expect(await claimEmailTeamInvites(sql, { userId: person, email: 'join@example.com' }, TTL)).toEqual({ claimed: 0, accepted: 0 });
  });

  it('does not bring back a member the business removed', async () => {
    const merchant = await business();
    const person = id();
    const removed = await member(merchant, person, 'removed');
    const invited = await member(merchant, 'email:former@example.com');
    expect(await claimEmailTeamInvites(sql, { userId: person, email: 'former@example.com' }, TTL)).toEqual({ claimed: 0, accepted: 0 });
    expect(await row(removed)).toMatchObject({ user_id: person, status: 'removed' });
    expect(await row(invited)).toMatchObject({ user_id: 'email:former@example.com', status: 'invited' });
  });

  it('refuses a claim that is not a real account id', async () => {
    await expect(claimEmailTeamInvites(sql, { userId: 'email:ada@example.com', email: 'ada@example.com' }, TTL)).rejects.toBeInstanceOf(
      MerchantOpsError,
    );
  });

  it('does not bind when the lifetime is unset or the invitation is older than it', async () => {
    const invited = await member(await business(), 'email:later@example.com');
    const person = id();
    expect(await claimEmailTeamInvites(sql, { userId: person, email: 'later@example.com' }, undefined)).toEqual({
      claimed: 0,
      accepted: 0,
    });
    await sql`UPDATE pay.merchant_team_members SET updated_at = now() - interval '2 hours' WHERE id = ${invited}`;
    expect(await claimEmailTeamInvites(sql, { userId: person, email: 'later@example.com' }, 60_000)).toEqual({ claimed: 0, accepted: 0 });
    expect(await row(invited)).toMatchObject({ user_id: 'email:later@example.com', status: 'invited' });
  });
});
