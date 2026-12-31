import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveTestDatabaseUrl, type TestDatabase } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { relayStaffAccountFreezeEvents } from '../controls/staff-account-freeze.js';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { relayKycCaseEvents } from '../kyc/cases.js';
import { relayDeathNoticeEvents } from './death-notices.js';
import { relaySecurityFactorEvents } from './factor-changed-notice.js';
import { relaySelfFreezeEvents } from './self-freeze-events.js';
import { relaySupportAccountFreezeEvents } from './support-account-freeze.js';

const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const USER = '11111111-1111-4111-8111-1111111111f1';
const STAFF = '22222222-2222-4222-8222-2222222222f2';
const RECORD = '33333333-3333-4333-8333-3333333333f3';
const CASE = '44444444-4444-4444-8444-4444444444f4';

type Relay = (deps: { sql: Sql; bus: MemoryEventBus; now: () => Date }) => Promise<number>;
const cases: readonly (readonly [what: string, relay: Relay, write: (sql: Sql) => Promise<unknown>])[] = [
  [
    'an account its owner froze',
    relaySelfFreezeEvents,
    (sql) => sql`INSERT INTO identity.account_self_freezes (user_id, reason) VALUES (${USER}, 'compromise')`,
  ],
  [
    'an account support froze',
    relaySupportAccountFreezeEvents,
    (sql) => sql`
      INSERT INTO identity.support_account_freezes (user_id, ticket_id, operator_id, reason, restriction_version, restriction_set)
      VALUES (${USER}, gen_random_uuid(), ${STAFF}, 'asked by phone', 1, true)`,
  ],
  [
    'an account staff froze',
    relayStaffAccountFreezeEvents,
    (sql) => sql`INSERT INTO identity.staff_account_freezes (id, user_id) VALUES (gen_random_uuid(), ${USER})`,
  ],
  [
    'a changed sign-in factor',
    relaySecurityFactorEvents,
    (sql) => sql`
      INSERT INTO identity.security_factor_events (user_id, notice_key, change, changed_at)
      VALUES (${USER}, 'factor-changed:1', 'password_changed', now())`,
  ],
  [
    'a notice of a death',
    relayDeathNoticeEvents,
    (sql) => sql`
      INSERT INTO identity.death_notices (subject_user_id, case_ref, reporter_kind, recorded_by, received_at)
      VALUES (${USER}, 'case-1', 'family', ${STAFF}, now())`,
  ],
  [
    'an identity check that was answered',
    relayKycCaseEvents,
    async (sql) => {
      await sql`INSERT INTO identity.kyc_records (id, user_id, tier, jurisdiction) VALUES (${RECORD}, ${USER}, 'basic', 'DE')`;
      await sql`INSERT INTO identity.kyc_cases (id, user_id, record_id, state, version) VALUES (${CASE}, ${USER}, ${RECORD}, 'submitted', 1)`;
      await sql`INSERT INTO identity.kyc_case_events (case_id, version, state) VALUES (${CASE}, 1, 'submitted')`;
    },
  ],
];

// Catches: a process that remembers "nothing to tell" and so passes on late that an account was frozen or its sign-in changed, when another process
// has written it.
describe('what another process wrote is told at the next look, on Postgres', () => {
  let db: TestDatabase;
  let other: Sql;
  beforeAll(async () => {
    const url = resolveTestDatabaseUrl(undefined, 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test');
    db = await createTestDatabase({ service: 'identity', url, migrations });
    other = postgres(db.url, { infer: true, max: 1, onnotice: () => undefined });
    await other`INSERT INTO identity.users (id, handle, email, password_hash) VALUES (${USER}, 'mara', 'mara@example.com', 'x')`;
  });
  afterAll(async () => {
    await other?.end({ timeout: 2 });
    await db?.drop();
  });

  it.each(cases)('%s', async (_what, relay, write) => {
    const deps = { sql: db.sql, bus: new MemoryEventBus('svc-identity'), now: () => new Date() };
    expect(await relay(deps)).toBe(0);
    await write(other);
    expect(await relay(deps)).toBe(1);
  });
});
