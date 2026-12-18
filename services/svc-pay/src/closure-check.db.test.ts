import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { serviceAuthHeadersForBody } from '@intafaced/contracts';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { registerClosureCheckRoute, runPayClosureCheck } from './closure-check.js';
import { createSqlScreeningCaseStore, screeningSubjectKey } from './screening/store.js';

const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));
const SECRET = 'svc-pay-closure-check-secret-at-least-32-characters';
const USER = '11111111-1111-4111-8111-111111111111';

let db: TestDatabase;
let stop: () => Promise<void> = async () => undefined;

beforeAll(async () => {
  let url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) {
    const container = await testPostgres('postgres:16-alpine')
      .withDatabase('intafaced_closure_check_test')
      .withUsername('intafaced')
      .withPassword('intafaced')
      .start();
    url = container.getConnectionUri();
    stop = async () => void (await container.stop());
  }
  db = await createTestDatabase({ service: 'pay', url, migrations });
}, 120_000);
afterAll(async () => {
  await db?.drop();
  await stop();
}, 30_000);

// Catches: the door svc-identity asks before closing an account losing the open screening case (#16090); compliance and held money
it('answers svc-identity with the open withdrawal and its screening case, and only for that person', async () => {
  await db.sql`
    INSERT INTO pay.withdrawals (user_id, asset_id, amount, rail, destination, client_ref, status, attempts)
    VALUES (${USER}, 'USDT', 5, 'crypto-native', ${db.sql.json({ kind: 'crypto', ref: 'test' })}, 'closure-1', 'pending', 0)`;
  await createSqlScreeningCaseStore(db.sql).save({
    subjectKind: 'withdrawal',
    subjectKey: screeningSubjectKey('withdrawal', [USER, 'closure-1']),
    status: 'review',
    factors: [],
    context: { partyRef: USER, amount: '5', assetId: 'USDT', provider: 'test' },
  });
  const app = Fastify();
  registerClosureCheckRoute(app, { internalSecret: SECRET, check: (input) => runPayClosureCheck(db.sql, input) });
  const ask = async (userId: string) => {
    const payload = JSON.stringify({ userId, subAccountIds: [] });
    const answer = await app.inject({
      method: 'POST',
      url: '/internal/closure-check',
      headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-identity', SECRET, payload) },
      payload,
    });
    expect(answer.statusCode).toBe(200);
    return answer.json<{ blockers: unknown }>().blockers;
  };
  expect(await ask(USER)).toEqual([
    { code: 'open_withdrawal_hold', count: 1 },
    { code: 'open_screening_case', count: 1 },
  ]);
  expect(await ask('22222222-2222-4222-8222-222222222222')).toEqual([]);
  await app.close();
});
