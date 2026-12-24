import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createActionApprovalRouter } from './action-approval-router.js';
import { ActionApprovalService } from './auth/action-approval-service.js';
import { MemoryActionApprovalStore } from './auth/action-approval-store.js';
import { staticFounderDirectory } from './auth/action-approval-audience.js';

const authConfig = {
  secret: 'an-identity-operator-gate-test-secret-long-enough-x',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const U1 = '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const U2 = '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const O1 = '33333333-cccc-4ccc-8ccc-cccccccccccc';
const O2 = '44444444-dddd-4ddd-8ddd-dddddddddddd';
const SESSION = '55555555-5555-4555-8555-555555555555';

async function ctxFor(userId: string, scopes: string[], extra: { apiKeyId?: string } = {}): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: SESSION, scopes: scopes as never, tier: 'none', mfa: true, ...extra },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-og' };
}

const ordinary = (id: string) => ctxFor(id, ['identity:write', 'bank:write']);
const operator = (id: string) => ctxFor(id, ['identity:write', 'admin:write']);

function build(privilegedUserIds: string[] = []) {
  const service = new ActionApprovalService(new MemoryActionApprovalStore(), {
    ttlSeconds: 60,
    founders: staticFounderDirectory(privilegedUserIds),
  });
  return { r: createActionApprovalRouter(service, { privilegedUserIds }), service };
}

const ledgerUnfreeze = {
  actionType: 'ledger.unfreeze',
  targetService: 'svc-ledger',
  targetId: 'posting_unfreeze',
  expectedVersion: '1',
  payloadHash: 'sha256:abc',
  policyVersion: 'v1',
};
const edgeKill = { ...ledgerUnfreeze, actionType: 'edge.kill', targetService: 'svc-edge', targetId: 'kill:trade' };
const methodRegister = { ...ledgerUnfreeze, actionType: 'p2p.method_register', targetService: 'svc-p2p', targetId: 'p2p.method_register' };
const unknownType = { ...ledgerUnfreeze, actionType: 'some.unregistered.thing', targetId: 'some.unregistered.thing' };

describe('operator action types need an operator principal', () => {
  it('refuses two ordinary TOTP users on propose for ledger.unfreeze, another operator type and an unknown type', async () => {
    const { r } = build();
    const u1 = r.createCaller(await ordinary(U1));
    for (const input of [ledgerUnfreeze, edgeKill, unknownType]) {
      await expect(u1.actionApproval.propose(input)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('refuses an ordinary user approving or rejecting an operator approval a real operator proposed', async () => {
    const { r } = build();
    const o1 = r.createCaller(await operator(O1));
    const u2 = r.createCaller(await ordinary(U2));
    const pending = await o1.actionApproval.propose(methodRegister);
    const bound = { approvalId: pending.approvalId, expectedPayloadHash: pending.payloadHash };
    await expect(u2.actionApproval.approve(bound)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(u2.actionApproval.reject({ approvalId: pending.approvalId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const o2 = r.createCaller(await operator(O2));
    await expect(o2.actionApproval.approve(bound)).resolves.toMatchObject({
      status: 'APPROVED',
      approverId: O2,
    });
  });

  it('an API key is never an operator, even carrying an admin scope', async () => {
    const { r } = build();
    const key = r.createCaller(await ctxFor(O1, ['identity:write', 'admin:write'], { apiKeyId: 'key-1' }));
    await expect(key.actionApproval.propose(ledgerUnfreeze)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
