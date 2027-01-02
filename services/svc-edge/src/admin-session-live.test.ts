import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { AuthError, issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { KillSwitchState } from './kill-switch.js';
import { createAdminApi } from './admin-api.js';
import { stubApprovalConsumer } from './action-approval-consume.js';
import { registerAdminRoutes } from './control-plane.js';
import { resetEdgeAuthorityState } from './live-authority.js';
import { KeyBuckets } from './rate-bucket.js';
import { registerRateLimitsDoor } from './rate-limits-door.js';
import { sessionLiveCheck } from './session-live.js';

const tokens: TokenConfig = {
  secret: 'test-only-signing-secret-at-least-32-characters-long',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

describe('operator authenticate requires a live session when wired', () => {
  it('rejects a signed token whose session the checker refuses', async () => {
    const admin = createAdminApi(new KillSwitchState(), {
      tokens,
      ledger: null,
      approvals: stubApprovalConsumer('44444444-4444-4444-8444-444444444444'),
      sessionLive: async () => {
        throw new AuthError('Operator session is not live', 'token.invalid');
      },
    });
    const { token } = await issueAccessToken(
      {
        userId: '11111111-1111-4111-8111-111111111111',
        sessionId: '22222222-2222-4222-8222-222222222222',
        scopes: ['admin:write'],
        tier: 'institutional',
        mfa: true,
      },
      tokens,
    );
    await expect(admin.authenticate(`Bearer ${token}`)).rejects.toMatchObject({ code: 'token.invalid' });
  });
});

it('the control desk reads only for somebody who proved a second factor', async () => {
  const admin = createAdminApi(new KillSwitchState(), {
    tokens,
    ledger: null,
    approvals: stubApprovalConsumer('44444444-4444-4444-8444-444444444444'),
  });
  for (const scope of ['admin:compliance', 'admin:treasury'] as const) {
    const as = async (mfa: boolean) => {
      const who = { userId: '11111111-1111-4111-8111-111111111111', sessionId: '22222222-2222-4222-8222-222222222222' };
      return `Bearer ${(await issueAccessToken({ ...who, scopes: [scope], tier: 'none', mfa }, tokens)).token}`;
    };
    await expect(admin.authenticateControlRead(await as(false)), scope).rejects.toMatchObject({ code: 'mfa.required' });
    await expect(admin.authenticateControlRead(await as(true)), scope).resolves.toMatchObject({ scopes: [scope] });
  }
});

describe('a sign-in check without an answer at the doors the edge serves itself', () => {
  afterEach(resetEdgeAuthorityState);
  const revoked = (subject: string) => ({
    status: 'denied',
    subject: JSON.parse(subject) as unknown,
    checkedAt: new Date().toISOString(),
    code: 'auth.credential_revoked',
  });

  // Catches: a door the edge serves itself turning a check without an answer into a 401 (#17102), or letting a revoked sign-in in; each door catches on its own.
  it.each([
    ['no answer in time', 503, () => new Promise<Response>(() => {})],
    ['a revoked sign-in', 401, async (body: string) => Response.json({ result: { data: revoked(body) } })],
  ])('%s is %i, for a customer and for staff', async (_name, status, answer) => {
    const sessionLive = sessionLiveCheck({
      identityUrl: 'http://identity.test',
      identityOwnershipSecret: 'synthetic-edge-private-read-secret-long-enough',
      timeoutMs: 20,
      fetch: (_url, init) => answer(String(init?.body)),
    });
    const app = Fastify();
    registerRateLimitsDoor(app, { tokens, sessionLive, buckets: new KeyBuckets(), costs: [], edgeLimit: null });
    registerAdminRoutes(
      app,
      createAdminApi(new KillSwitchState(), {
        tokens,
        ledger: null,
        approvals: stubApprovalConsumer('44444444-4444-4444-8444-444444444444'),
        sessionLive,
      }),
    );
    const { token } = await issueAccessToken(
      {
        userId: '11111111-1111-4111-8111-111111111111',
        sessionId: '22222222-2222-4222-8222-222222222222',
        scopes: ['admin:write', 'admin:treasury'],
        tier: 'institutional',
        mfa: true,
      },
      tokens,
    );
    try {
      for (const url of [
        '/api/edge/rate-limits/usage',
        '/api/edge/rate-limits/keys/33333333-3333-4333-8333-333333333333/usage',
        '/admin/status',
        '/admin/ledger/reconciliation/controls',
      ]) {
        const reply = await app.inject({ url, headers: { authorization: `Bearer ${token}` } });
        expect(reply.statusCode, url).toBe(status);
        expect(reply.headers['retry-after'], url).toBe(status === 503 ? '1' : undefined);
        expect(reply.json(), url).toMatchObject({ code: status === 503 ? 'edge.authority_unavailable' : 'token.invalid' });
      }
    } finally {
      await app.close();
    }
  });
});
