import { describe, expect, it, vi } from 'vitest';
import { type TokenConfig } from '@intafaced/auth';
import { actionApprovalConsumeInputSchema, actionApprovalSchema } from '@intafaced/contracts';
import { createAdminApi } from './admin-api.js';
import { type ActionApprovalConsumer } from './action-approval-consume.js';
import { KillSwitchState } from './kill-switch.js';

process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';

vi.stubEnv('APP_ENV', 'test');

const tokens: TokenConfig = {
  secret: 'test-only-signing-secret-at-least-32-characters-long',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const OPERATOR = '11111111-1111-4111-8111-111111111111';
const CONFIRM = '44444444-4444-4444-8444-444444444444';

function toggle(
  overrides: {
    module?: string;
    disabled?: boolean;
    reason?: string;
    confirmOperatorId?: string | null;
    approvalId?: string;
    operationId?: string;
  } = {},
) {
  return {
    module: 'trade',
    disabled: true,
    reason: 'stale prices on the book',
    confirmOperatorId: CONFIRM,
    approvalId: 'appr-1',
    operationId: 'op-1',
    ...overrides,
  };
}






describe('applying a toggle', () => {
  const operator = { userId: OPERATOR } as never;






  it('refuses a halt or resume unless the consumed approver is present and distinct from the operator', async () => {
    const otherRequester = '55555555-5555-4555-8555-555555555555';
    const consumed = (approverId: string | null, requesterId = otherRequester): ActionApprovalConsumer => ({
      async consume(input) {
        const parsed = actionApprovalConsumeInputSchema.parse(input);
        return actionApprovalSchema.parse({
          ...parsed,
          actionType: parsed.targetId,
          requesterId,
          approverId,
          policyVersion: 'v1',
          createdAt: '2026-09-09T12:00:00.000Z',
          expiresAt: '2026-09-09T12:10:00.000Z',
          status: 'CONSUMED',
        });
      },
    });
    const withApprover = (approverId: string | null, requesterId?: string) => {
      const state = new KillSwitchState();
      return { state, admin: createAdminApi(state, { tokens, ledger: null, approvals: consumed(approverId, requesterId) }) };
    };

    const same = withApprover(OPERATOR, CONFIRM);
    await expect(same.admin.apply(toggle(), operator)).rejects.toMatchObject({ name: 'DualControlError', code: 'missing_operator' });
    expect(same.state.isKilled('trade')).toBe(false);
    expect(same.admin.read().audit).toHaveLength(0);

    const missing = withApprover(null, CONFIRM);
    await expect(missing.admin.apply(toggle({ module: 'pay' }), operator)).rejects.toMatchObject({ code: 'missing_operator' });
    expect(missing.state.isKilled('pay')).toBe(false);

    const blank = withApprover('   ', CONFIRM);
    await expect(blank.admin.apply(toggle({ module: 'identity' }), operator)).rejects.toMatchObject({ code: 'missing_operator' });
    expect(blank.state.isKilled('identity')).toBe(false);

    const state = new KillSwitchState();
    const distinct = createAdminApi(state, { tokens, ledger: null, approvals: consumed(CONFIRM) });
    const halted = await distinct.apply(toggle(), operator);
    expect(halted.confirmOperatorId).toBe(CONFIRM);
    expect(halted.changed).toBe(true);
    expect(state.isKilled('trade')).toBe(true);

    const oneOperatorResume = createAdminApi(state, { tokens, ledger: null, approvals: consumed(OPERATOR, CONFIRM) });
    await expect(
      oneOperatorResume.apply(toggle({ disabled: false, reason: 'feed recovered, resuming the market' }), operator),
    ).rejects.toMatchObject({ code: 'missing_operator' });
    expect(state.isKilled('trade')).toBe(true);

    const resumed = await distinct.apply(toggle({ disabled: false, reason: 'feed recovered, resuming the market' }), operator);
    expect(resumed.confirmOperatorId).toBe(CONFIRM);
    expect(resumed.changed).toBe(true);
    expect(state.isKilled('trade')).toBe(false);
  });


});



