import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createActionApprovalRouter } from './action-approval-router.js';
import { ActionApprovalService } from './auth/action-approval-service.js';
import { MemoryActionApprovalStore } from './auth/action-approval-store.js';
import { audienceOfApproval, staticFounderDirectory } from './auth/action-approval-audience.js';
import { identityActionPayloadHash, requirePrivilegedDualControl } from './auth/privileged-dual-control.js';
import { TradeIdentityAuthError } from './auth/trade-identity-auth.js';

const authConfig = {
  secret: 'an-identity-who-decides-test-secret-long-enough-x',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const F1 = '11111111-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const F2 = '22222222-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const ASKS = '33333333-cccc-4ccc-8ccc-cccccccccccc';
const DECIDES = '44444444-dddd-4ddd-8ddd-dddddddddddd';
const SESSION = '55555555-5555-4555-8555-555555555555';
const ENDED = '66666666-6666-4666-8666-666666666666';
const HASH = `sha256:${'a'.repeat(64)}`;

async function who(userId: string, scopes: string[], at: { mfa?: boolean; sessionId?: string } = {}): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: at.sessionId ?? SESSION, scopes: scopes as never, tier: 'none', mfa: at.mfa ?? true },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-wd' };
}

function build() {
  const service = new ActionApprovalService(new MemoryActionApprovalStore(), {
    ttlSeconds: 60,
    founders: staticFounderDirectory([F1, F2]),
  });
  return createActionApprovalRouter(service, {
    privilegedUserIds: [F1, F2],
    assertStaffSessionLive: async (sessionId) => {
      if (sessionId === ENDED) throw new TradeIdentityAuthError('ended', 'auth.session_revoked');
    },
  });
}

const ask = (actionType: string, targetService = 'svc-identity', targetId = actionType) => ({
  actionType,
  targetService,
  targetId,
  expectedVersion: '1',
  payloadHash: HASH,
  policyVersion: 'v1',
});

describe('who decides on a request', () => {
  it('is settled by what would be done at the edge, whatever the request calls itself', async () => {
    const r = build();
    for (const name of ['harmless.note', 'edge.compliance_disposition']) {
      expect(audienceOfApproval({ actionType: name, targetService: ' SVC-Edge ', targetId: 'Kill:trade' })).toBe('founder');
      await expect(
        r.createCaller(await who(ASKS, ['admin:write'])).actionApproval.propose(ask(name, 'svc-edge', 'kill:trade')),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
  });

  it('is a desk that may take such a decision', async () => {
    const r = build();
    const cases: [string, string[], string[][]][] = [
      ['kyc.approve', ['admin:compliance'], [['admin:read'], ['market:ops'], ['support:ops'], ['admin:write']]],
      ['affiliates.freeze', ['admin:write'], [['admin:read'], ['market:ops'], ['support:ops'], ['admin:compliance']]],
      ['harmless.note', ['support:ops'], [['admin:read'], ['market:ops']]],
    ];
    for (const [name, fits, others] of cases) {
      const asked = await r.createCaller(await who(ASKS, ['admin:write', 'admin:compliance'])).actionApproval.propose(ask(name));
      const bound = { approvalId: asked.approvalId, expectedPayloadHash: HASH };
      for (const scopes of others) {
        const other = r.createCaller(await who(DECIDES, scopes));
        await expect(other.actionApproval.approve(bound), `${name} by ${scopes[0]}`).rejects.toMatchObject({ code: 'FORBIDDEN' });
        await expect(other.actionApproval.reject({ approvalId: asked.approvalId })).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }
      await expect(r.createCaller(await who(DECIDES, fits)).actionApproval.approve(bound)).resolves.toMatchObject({ status: 'APPROVED' });
    }
  });

  it('is somebody who proved a second factor and whose session still runs', async () => {
    const r = build();
    const scopes = ['admin:write'];
    const note = ask('harmless.note');
    await expect(r.createCaller(await who(ASKS, scopes, { mfa: false })).actionApproval.propose(note)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(r.createCaller(await who(ASKS, scopes, { sessionId: ENDED })).actionApproval.propose(note)).rejects.toMatchObject({
      message: expect.stringContaining('auth.session_revoked'),
    });
    const asked = await r.createCaller(await who(ASKS, scopes)).actionApproval.propose(note);
    const ended = r.createCaller(await who(DECIDES, scopes, { sessionId: ENDED }));
    await expect(ended.actionApproval.approve({ approvalId: asked.approvalId, expectedPayloadHash: HASH })).rejects.toMatchObject({
      message: expect.stringContaining('auth.session_revoked'),
    });
    await expect(ended.actionApproval.reject({ approvalId: asked.approvalId })).rejects.toMatchObject({
      message: expect.stringContaining('auth.session_revoked'),
    });
  });
});

it('only the person who asked for it applies what two people agreed on', async () => {
  const r = build();
  const asked = await r.createCaller(await who(F1, ['admin:write'])).actionApproval.propose(ask('edge.kill', 'svc-edge', 'kill:trade'));
  await r.createCaller(await who(F2, ['admin:write'])).actionApproval.approve({ approvalId: asked.approvalId, expectedPayloadHash: HASH });
  const use = {
    approvalId: asked.approvalId,
    operationId: asked.operationId,
    payloadHash: HASH,
    targetService: 'svc-edge' as const,
    targetId: 'kill:trade',
    expectedVersion: '1',
  };
  for (const other of [ASKS, F2]) {
    await expect(r.createCaller(await who(other, ['admin:write'])).actionApproval.consumeForEdge(use)).rejects.toMatchObject({
      message: expect.stringContaining('action_approval.not_requester'),
    });
  }
  await expect(r.createCaller(await who(F1, ['admin:write'])).actionApproval.consumeForEdge(use)).resolves.toMatchObject({
    status: 'CONSUMED',
  });
});

// Catches: a third colleague setting off what two others agreed on, through an action of this service.
it('holds for what this service does itself', async () => {
  const approvals = new ActionApprovalService(new MemoryActionApprovalStore(), {
    ttlSeconds: 60,
    founders: staticFounderDirectory([F1, F2]),
  });
  const payloadHash = identityActionPayloadHash('kyc.reject', { recordId: 'r1' });
  const asked = await approvals.propose(F1, { ...ask('kyc.reject'), payloadHash });
  await approvals.approve(F2, asked.approvalId, payloadHash);
  const run = (actorId: string) =>
    requirePrivilegedDualControl(approvals, {
      actorId,
      approvalId: asked.approvalId,
      operationId: asked.operationId,
      targetId: 'kyc.reject',
      fields: { recordId: 'r1' },
    });
  for (const other of [DECIDES, F2]) await expect(run(other)).rejects.toMatchObject({ code: 'action_approval.not_requester' });
  await expect(run(F1)).resolves.toEqual({ requesterId: F1, approverId: F2 });
});
