import { describe, expect, it, vi } from 'vitest';
import { AuthError, issueAccessToken, type TokenConfig } from '@intafaced/auth';
import { actionApprovalConsumeInputSchema, actionApprovalSchema } from '@intafaced/contracts';
import { createAdminApi, type LedgerOperatorCall } from './admin-api.js';
import { stubApprovalConsumer, type ActionApprovalConsumer } from './action-approval-consume.js';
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
const SESSION = '22222222-2222-4222-8222-222222222222';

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

async function tokenWith(scopes: string[], mfa: boolean): Promise<string> {
  const { token } = await issueAccessToken({ userId: OPERATOR, sessionId: SESSION, scopes, tier: 'institutional', mfa }, tokens);
  return `Bearer ${token}`;
}

function api(ledger: LedgerOperatorCall | null = null) {
  const state = new KillSwitchState();
  return {
    state,
    admin: createAdminApi(state, { tokens, ledger, approvals: stubApprovalConsumer('44444444-4444-4444-8444-444444444444') }),
  };
}

describe('who may reach the control plane', () => {
  it('refuses a caller with no token', async () => {
    await expect(api().admin.authenticate(undefined)).rejects.toBeInstanceOf(AuthError);
  });

  it('refuses an operator who has not passed a second factor', async () => {
    const header = await tokenWith(['admin:write'], false);
    await expect(api().admin.authenticate(header)).rejects.toMatchObject({ code: 'mfa.required' });
  });
});

describe('the treasury authority is not the module authority', () => {
  it('refuses admin:write on the ledger freeze', async () => {
    const header = await tokenWith(['admin:write'], true);
    await expect(api().admin.authenticateTreasury(header)).rejects.toMatchObject({ code: 'scope.denied' });
  });

  it('takes admin:read with a second factor for the ledger lookups only, and refuses it without one', async () => {
    await expect(api().admin.authenticateLookup(await tokenWith(['admin:read'], true))).resolves.toMatchObject({ userId: OPERATOR });
    await expect(api().admin.authenticateLookup(await tokenWith(['admin:read'], false))).rejects.toMatchObject({ code: 'mfa.required' });
    await expect(api().admin.authenticateLookup(await tokenWith(['market:ops'], true))).rejects.toMatchObject({ code: 'scope.denied' });
    await expect(api().admin.authenticateTreasury(await tokenWith(['admin:read'], true))).rejects.toMatchObject({ code: 'scope.denied' });
  });

  it('does not let admin:treasury alone halt a module — the reverse is also true', async () => {
    const header = await tokenWith(['admin:treasury'], true);
    await expect(api().admin.authenticate(header)).rejects.toMatchObject({ code: 'scope.denied' });
  });
});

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

  it('refuses missing approval ids — a typed-in second name is not enough', async () => {
    const { state, admin } = api();
    await expect(admin.apply(toggle({ approvalId: '', operationId: '' }), operator)).rejects.toThrow(/typed-in second name/);
    await expect(admin.apply({ module: 'trade', disabled: true, reason: 'stale prices on the book' }, operator)).rejects.toThrow(
      /typed-in second name/,
    );
    expect(state.isKilled('trade')).toBe(false);
  });
});

describe('reaching the ledger freeze', () => {
  it('forwards the operator OWN token, so svc-ledger writes the actor itself', async () => {
    const call = vi.fn<LedgerOperatorCall>().mockResolvedValue({ status: 200, body: { frozen: true } });
    await api(call).admin.setFreeze(
      true,
      { reason: 'reconciliation mismatch on BTC', approvalId: 'appr-1', operationId: 'op-1' },
      'Bearer operator-token',
    );

    expect(call).toHaveBeenCalledWith('/operator/freeze', 'POST', 'Bearer operator-token', {
      reason: 'reconciliation mismatch on BTC',
      approvalId: 'appr-1',
      operationId: 'op-1',
    });
  });

  it('refuses freeze without approval ids before it leaves the edge', async () => {
    const call = vi.fn<LedgerOperatorCall>().mockResolvedValue({ status: 200, body: {} });
    await expect(api(call).admin.setFreeze(true, { reason: 'reconciliation mismatch on BTC' }, 'Bearer t')).rejects.toThrow(
      /typed-in second name/,
    );
    expect(call).not.toHaveBeenCalled();
  });
});
