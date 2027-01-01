import { expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { fakeSql } from '@intafaced/service-kit/testing';
import { createListSessionsRouter } from './list-sessions-router.js';

const auth = {
  secret: 'TEST-the-word-of-this-test-alone-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const ANN = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';

// Catches: somebody's devices, places and addresses in the file another person takes with them. It is the only read of that file that names whose it is.
it('lists nobody else’s devices, and never even asks for them', async () => {
  let asked = 0;
  const sql = fakeSql<Sql>(() => (asked++, []));
  const { token } = await issueAccessToken(
    { userId: BEN, sessionId: '55555555-5555-4555-8555-555555555555', scopes: ['identity:read'] as never, tier: 'none', mfa: true },
    auth,
  );
  const ctx: Context = { principal: await verifyAccessToken(token, auth), service: null, region: 'DE', requestId: 'TEST' };
  const as = createListSessionsRouter(sql).createCaller(ctx);
  await expect(as.listSessions({ userId: ANN, limit: 10 })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  expect(asked).toBe(0);
  await expect(as.listSessions({ userId: BEN, limit: 10 })).resolves.toMatchObject({ userId: BEN });
});
