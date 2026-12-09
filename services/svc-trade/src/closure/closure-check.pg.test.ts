/**
 * Trade closure check. Fails on main: there is no route.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { retainRawBody, serviceAuthHeadersForBody } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { registerClosureCheck } from './closure-check.js';

function adminUrl(): string {
  const raw = process.env.TEST_DATABASE_URL?.trim();
  if (!raw) throw new Error('TEST_DATABASE_URL is unset');
  const url = new URL(raw);
  if (!url.pathname.replace(/^\//, '').endsWith('_test')) url.pathname = '/intafaced_test';
  return url.toString();
}

const SECRET = 'trade-closure-check-secret-at-least-32-chars';
const USER = '11111111-1111-4111-8111-111111111111';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

// PG-hard: never skip-green. TEST_DATABASE_URL is required; an unset or unreachable
// database fails this suite instead of skipping it.
const db: TestDatabase = await createTestDatabase({ service: 'trade', url: adminUrl(), migrations });
const app = Fastify();
retainRawBody(app);
registerClosureCheck(app, { sql: db.sql, secret: SECRET });

beforeEach(async () => {
  await db.sql`TRUNCATE trade.convert_quotes, trade.positions, trade.orders, trade.markets RESTART IDENTITY CASCADE`;
});
afterAll(async () => {
  await app.close();
  await db.drop();
});

async function post(body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body);
  return app.inject({
    method: 'POST',
    url: '/internal/closure-check',
    payload: raw,
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-identity', secret, raw) },
  });
}

describe('scope sub_accounts leaves the main account out', () => {
  const SUB = '33333333-3333-4333-8333-333333333333';

  it('refuses a sub-account question that names no sub-account, and an unknown scope', async () => {
    for (const body of [
      { userId: USER, subAccountIds: [], scope: 'sub_accounts' },
      { userId: USER, subAccountIds: [USER], scope: 'sub_accounts' },
      { userId: USER, subAccountIds: [SUB], scope: 'everything' },
    ]) {
      const response = await post(body);
      expect(response.statusCode).toBe(400);
      expect(response.json()).not.toHaveProperty('blockers');
    }
  });
});
