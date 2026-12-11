import { describe, expect, it, vi } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import { type Context } from '@intafaced/contracts';
import { SAME_PERSON_ACTION_TYPES } from '@intafaced/contracts/action-approval';
import { createActionApprovalRouter, type SamePersonFactorVerifier } from './action-approval-router.js';
import { ActionApprovalService } from './auth/action-approval-service.js';
import { MemoryActionApprovalStore } from './auth/action-approval-store.js';

const authConfig = {
  secret: 'an-identity-same-person-router-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SESSION = '44444444-4444-4444-8444-444444444444';
const HASH = `sha256:${'c'.repeat(64)}`;

async function sessionCtx(userId: string, extra: { apiKeyId?: string; subAccountId?: string } = {}): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: SESSION, scopes: ['identity:write'], tier: 'none', mfa: false, ...extra },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-sp' };
}

const passkey = {
  id: 'cred',
  rawId: 'cred',
  type: 'public-key' as const,
  response: { clientDataJSON: 'x', authenticatorData: 'y', signature: 'z' },
};

function build(verify?: SamePersonFactorVerifier) {
  const service = new ActionApprovalService(new MemoryActionApprovalStore(), { ttlSeconds: 60 });
  const r = createActionApprovalRouter(service, verify ? { verifyFactor: verify } : {});
  return { r, service };
}

describe('actionApproval.createSamePerson', () => {
  it('refuses every identity.step_up.* security change before any factor check', async () => {
    const verify = vi.fn<SamePersonFactorVerifier>(async () => undefined);
    const { r, service } = build(verify);
    const create = vi.spyOn(service, 'createSamePerson');
    const caller = r.createCaller(await sessionCtx(A));
    const securityTypes = SAME_PERSON_ACTION_TYPES.filter((t) => t.startsWith('identity.step_up.'));
    expect(securityTypes).toContain('identity.step_up.passkey_remove');
    for (const actionType of securityTypes) {
      await expect(
        caller.actionApproval.createSamePerson({ actionType: actionType as never, payloadHash: HASH, totpCode: '123456' }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
      await expect(
        caller.actionApproval.createSamePerson({ actionType: actionType as never, payloadHash: HASH, webauthn: passkey }),
      ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
    }
    expect(verify).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
