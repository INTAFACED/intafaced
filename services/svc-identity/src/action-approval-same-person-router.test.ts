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
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SESSION = '44444444-4444-4444-8444-444444444444';
const HASH = `sha256:${'c'.repeat(64)}`;
const TYPE = 'bank.step_up.transfers.toUser';

async function sessionCtx(userId: string, extra: { apiKeyId?: string; subAccountId?: string } = {}): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: SESSION, scopes: ['identity:write'], tier: 'none', mfa: false, ...extra },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-sp' };
}

function serviceCtx(service: string | null): Context {
  return { principal: null, service, region: 'DE', requestId: 'req-sp' };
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
  it('verifies a TOTP code for this user and session, then mints an approval only they can spend, once', async () => {
    const verify = vi.fn<SamePersonFactorVerifier>(async () => undefined);
    const { r } = build(verify);
    const caller = r.createCaller(await sessionCtx(A));
    const a = await caller.actionApproval.createSamePerson({ actionType: TYPE, payloadHash: HASH, totpCode: '123456' });
    expect(verify).toHaveBeenCalledWith({
      userId: A,
      sessionId: SESSION,
      totpCode: '123456',
      deviceBinding: { scope: TYPE, payloadHash: HASH },
    });
    expect(a).toMatchObject({ kind: 'same_person', status: 'APPROVED', requesterId: A, approverId: A });

    const consumeInput = {
      approvalId: a.approvalId,
      operationId: a.operationId,
      payloadHash: HASH,
      targetService: 'svc-bank',
      targetId: a.targetId,
      expectedVersion: a.expectedVersion,
      principalUserId: A,
      principalSessionId: SESSION,
    };
    const bank = r.createCaller(serviceCtx('svc-bank'));
    await expect(bank.actionApproval.consume({ ...consumeInput, principalUserId: B })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(caller.actionApproval.consume(consumeInput)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(bank.actionApproval.consume(consumeInput)).resolves.toMatchObject({ status: 'CONSUMED', kind: 'same_person' });
    await expect(bank.actionApproval.consume(consumeInput)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });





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
