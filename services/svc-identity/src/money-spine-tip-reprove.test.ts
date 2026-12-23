import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { AuthError, type AuthService } from './auth/auth-service.js';
import type { RankService } from './rank/rank-service.js';
import { createIdentityRouter } from './router.js';
import { stubActionApprovals } from './auth/privileged-dual-control.js';

const authConfig = {
  secret: 'identity-money-spine-tip-reprove-secret',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const OWNER = '11111111-1111-4111-8111-111111111111';
const SESSION = '44444444-4444-4444-8444-444444444444';
const SUB_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

async function ctx(scopes: string[], opts: { userId?: string } = {}): Promise<Context> {
  if (scopes.length === 0) return { principal: null, service: null, region: 'DE', requestId: 'req-spine' };
  const { token } = await issueAccessToken(
    {
      userId: opts.userId ?? OWNER,
      sessionId: SESSION,
      scopes,
      tier: 'none',
      mfa: true,
    },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-spine' };
}

const codeOf = (err: unknown) => (err as { code?: string }).code;

describe('D26-P2-12 tip re-prove — identity money doors', () => {
  it('assertTransferDoor is mounted and refuses missing ids', async () => {
    let doorCalls = 0;
    const auth = {
      assertSubAccountTransferDoor: async () => {
        doorCalls += 1;
        throw new AuthError('from and to sub-account ids are required', 'auth.sub_account_required');
      },
    } as unknown as AuthService;

    const router = createIdentityRouter(auth, {} as RankService, {
      actionApprovals: stubActionApprovals(),
      registrationOpen: true,
    });

    expect(Object.keys(router._def.procedures)).toContain('subAccounts.assertTransferDoor');

    const api = router.createCaller(await ctx(['identity:write'], { userId: OWNER }));
    const err = await api.subAccounts.assertTransferDoor({ fromSubAccountId: SUB_A, toSubAccountId: null }).catch((e: unknown) => e);

    expect(doorCalls).toBe(1);
    expect(codeOf(err)).toBe('BAD_REQUEST');
    expect((err as { cause?: { code?: string } }).cause?.code).toBe('auth.sub_account_required');
  });
});
