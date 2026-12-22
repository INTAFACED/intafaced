import { readdirSync, readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext } from '@intafaced/contracts/edge';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createPayRouter } from './router.js';

const DRIZZLE = new URL('../drizzle/', import.meta.url);
const migrations = readdirSync(DRIZZLE)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(new URL(f, DRIZZLE), 'utf8'));

const SECRET = 'a-pay-router-test-edge-secret-long-enough';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-pay' });
const anonymous = edgeContext({ headers: {}, id: 'req-anonymous' });

function signedIn(scopes: string[]) {
  const id = '11111111-1111-4111-8111-111111111111';
  const principal = { sub: id, userId: id, sid: id, scopes, tier: 'basic', mfa: false, expiresAt: new Date(Date.now() + 60_000) };
  const raw = encodePrincipal(principal as unknown as Principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed-in',
  });
}

describe('the two reads svc-pay still answers', () => {
  let db: TestDatabase;
  let stop = async (): Promise<void> => undefined;

  beforeAll(async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) {
      const container = await testPostgres('postgres:16-alpine').withDatabase('pay_test').start();
      url = container.getConnectionUri();
      stop = async () => void (await container.stop());
    }
    db = await createTestDatabase({ service: 'pay', url, migrations });
    await db.sql`
      INSERT INTO pay.withdrawal_limits (tier, asset_id, per_tx, rolling_24h, updated_by)
      VALUES ('full', 'USDT', '1000', '5000', 'test'), ('basic', 'USDT', '10.50', '15', 'test'), ('basic', 'USDC', NULL, NULL, 'test')`;
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await stop();
  }, 30_000);

  it('shows a signed-in person the published limits, and never a cleared one as a figure', async () => {
    const limits = [
      { tier: 'basic', assetId: 'USDT', perTx: '10.5', rolling24h: '15' },
      { tier: 'full', assetId: 'USDT', perTx: '1000', rolling24h: '5000' },
    ];
    for (const enforced of [true, false]) {
      const caller = createPayRouter(db.sql, { enforced }).createCaller(signedIn(['trade:read']));
      await expect(caller.withdrawal.tierLimits({})).resolves.toEqual({ enforced, limits });
    }
  });

  it('has nothing waiting for a signed-in person', async () => {
    const caller = createPayRouter(db.sql, { enforced: true }).createCaller(signedIn([]));
    await expect(caller.workItems.list()).resolves.toEqual({ items: [] });
  });

  it('refuses a caller who is not signed in, and one without the read permission', async () => {
    const out = createPayRouter(db.sql, { enforced: true }).createCaller(anonymous);
    await expect(out.workItems.list()).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(out.withdrawal.tierLimits({})).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    const noScope = createPayRouter(db.sql, { enforced: true }).createCaller(signedIn([]));
    await expect(noScope.withdrawal.tierLimits({})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
