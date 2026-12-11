import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createActionApprovalRouter } from './action-approval-router.js';
import { staticFounderDirectory } from './auth/action-approval-audience.js';
import { approvalPolicySource } from './auth/action-approval-policy.js';
import { ActionApprovalService } from './auth/action-approval-service.js';
import { MemoryActionApprovalStore } from './auth/action-approval-store.js';

const authConfig = {
  secret: 'an-identity-action-approval-policy-router-test-secret',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const FOUNDER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const FOUNDER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OPERATOR_C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SESSION = '44444444-4444-4444-8444-444444444444';


const policy = (over: Record<string, string> = {}) =>
  JSON.stringify({
    'ops.ledger.reverse': { requiredApprovals: '2', approverAudience: 'operator', applier: 'svc-ops', maxAgeSeconds: '600', ...over },
  });

async function ctx(userId: string, scopes: string[]): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-policy' };
}


function rig(raw: { value: string | undefined }) {
  const store = new MemoryActionApprovalStore();
  const svc = new ActionApprovalService(store, {
    ttlSeconds: 600,
    founders: staticFounderDirectory([FOUNDER_A, FOUNDER_B]),
    policies: approvalPolicySource(() => raw.value),
  });
  return { store, r: createActionApprovalRouter(svc) };
}

const OPERATOR = ['identity:write', 'admin:write'];
const SUPPORT = ['identity:write', 'support:ops'];
const PLAIN = ['identity:read', 'identity:write'];


describe('actionApproval.policies', () => {
  it('lists every governed type for an operator or founder, blank shown as unset with the typed code', async () => {
    const { r } = rig({ value: policy() });
    for (const scopes of [OPERATOR, SUPPORT]) {
      const read = await r.createCaller(await ctx(OPERATOR_C, scopes)).actionApproval.policies();
      expect(read.policies.map((p) => p.actionType)).toEqual([
        'ops.ledger.reverse',
        'ops.ledger.adjust',
        'identity.staff.invite',
        'identity.staff.disable',
        'identity.staff.remove',
        'identity.roles.define',
        'identity.roles.assign',
        'identity.roles.unassign',
      ]);
      expect(read.policies[0]).toMatchObject({
        state: 'set',
        policy: { requiredApprovals: 2, approverAudience: 'operator', applier: 'svc-ops', maxAgeSeconds: 600 },
      });
      expect(read.policies[1]).toEqual({ state: 'unset', actionType: 'ops.ledger.adjust', code: 'action_approval.policy_unset' });
      for (const entry of read.policies.slice(2)) expect(entry).toMatchObject({ state: 'unset', code: 'action_approval.policy_unset' });
    }
    const founderRead = await r.createCaller(await ctx(FOUNDER_B, PLAIN)).actionApproval.policies();
    expect(founderRead.policies).toHaveLength(8);
  });

});
