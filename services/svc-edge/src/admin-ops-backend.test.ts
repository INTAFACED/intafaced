import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { createAdminApi } from './admin-api.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes } from './control-plane.js';
import { KillSwitchState } from './kill-switch.js';

// These suites read the live process env for the sanctions-screening posture. An
// unset APP_ENV is production-like and refuses by design, so they declare the test env.
vi.stubEnv('APP_ENV', 'test');

const tokens: TokenConfig = {
  secret: 'test-only-signing-secret-at-least-32-characters-long',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const OPERATOR = '11111111-1111-4111-8111-111111111111';
const SESSION = '22222222-2222-4222-8222-222222222222';
const APPROVER = '44444444-4444-4444-8444-444444444444';

async function bearer(scopes: string[], mfa = true): Promise<string> {
  const { token } = await issueAccessToken({ userId: OPERATOR, sessionId: SESSION, scopes, tier: 'institutional', mfa }, tokens);
  return `Bearer ${token}`;
}

describe('admin ops back end on the edge', () => {
  it('refuses a one-operator disposition before anything is cleared', async () => {
    const app = Fastify({ logger: false });
    const admin = createAdminApi(new KillSwitchState(), { tokens, ledger: null, approvals: stubApprovalConsumer(APPROVER) });
    registerAdminRoutes(app, admin);
    await app.ready();
    const headers = { authorization: await bearer(['admin:write']) };
    await app.inject({
      method: 'POST',
      url: '/admin/compliance/queue/open',
      headers,
      payload: { id: 'hit-1', kind: 'manual', subjectId: 'user-1' },
    });
    const refused = await app.inject({
      method: 'POST',
      url: '/admin/compliance/queue/disposition',
      headers,
      payload: { itemId: 'hit-1', status: 'cleared', reason: 'evidence checked by one person' },
    });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toMatchObject({ code: 'action_approval.missing' });
    const queue = await app.inject({ method: 'GET', url: '/admin/compliance/queue', headers });
    expect(queue.json().items).toHaveLength(1);
    await app.close();
  });
});
