import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify from 'fastify';
import { retainRawBody } from '@intafaced/contracts/raw-body';
import { serviceAuthHeadersForBody } from '@intafaced/contracts/service-auth';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { registerClosureCheck } from './closure-check.js';
import type { VenueLeft } from './venue-left.js';

const drizzle = join(import.meta.dirname, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));
const SECRET = 'svc-trade-closure-check-secret-at-least-32-characters';
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '11111111-1111-4111-8111-111111111112';
const OWNER = `0x${'11'.repeat(20)}`;
const NOTHING: VenueLeft = { positions: 0, orders: 0, walletNotKept: false, balances: [] };

let db: TestDatabase;
beforeAll(async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  if (url.pathname === '/test') url.pathname = '/intafaced_test';
  db = await createTestDatabase({ service: 'trade', url: url.toString(), migrations });
}, 120_000);
afterAll(() => db?.drop());

async function ask(userId: string, venueLeft: (userId: string) => Promise<VenueLeft>, more: object = {}) {
  const app = Fastify();
  retainRawBody(app);
  registerClosureCheck(app, { sql: db.sql, secret: SECRET, venueLeft });
  const payload = JSON.stringify({ userId, subAccountIds: [], ...more });
  const answer = await app.inject({
    method: 'POST',
    url: '/internal/closure-check',
    headers: { 'content-type': 'application/json', ...serviceAuthHeadersForBody('svc-identity', SECRET, payload) },
    payload,
  });
  return { status: answer.statusCode, body: answer.json<{ blockers?: unknown; balances?: unknown }>() };
}

// Catches: an account that closes while a trade, an order or a plan of its person goes on without them
it('names what is open at the venues beside our own books, only for that person, and refuses when it was not read', async () => {
  await db.sql`
    INSERT INTO trade.user_venue_algo_orders (id, user_id, venue_id, owner, client_key, kind, symbol, side, total_qty, duration_ms,
      slice_interval_ms, lot_size, plan, agent_address, region, status, created_at, updated_at)
    VALUES (${OTHER}, ${USER}, 'test-venue', ${OWNER}, 'closing', 'twap', 'BTC-PERP', 'buy', 1, 60000, 1000, 1, '{}', ${OWNER}, 'DE',
      'active', now(), now())`;
  const open: VenueLeft = { positions: 2, orders: 3, walletNotKept: true, balances: [{ assetId: 'USDC', amount: '0.000001' }] };
  expect(await ask(USER, async () => open)).toEqual({
    status: 200,
    body: {
      asOf: expect.any(String),
      blockers: [
        { code: 'open_order', count: 3 },
        { code: 'open_position', count: 2 },
        { code: 'running_plan', count: 1 },
        { code: 'wallet_not_kept', count: 1 },
      ],
      balances: open.balances,
    },
  });
  expect((await ask(OTHER, async () => NOTHING)).body).toMatchObject({ blockers: [], balances: [] });
  const down = async () => {
    throw new Error('the venue is down');
  };
  expect((await ask(USER, down)).status).toBe(503);
  // One sub-account that goes away takes nothing of the person's own with it.
  expect((await ask(USER, down, { subAccountIds: [OTHER], scope: 'sub_accounts' })).body).toMatchObject({ blockers: [] });
});
