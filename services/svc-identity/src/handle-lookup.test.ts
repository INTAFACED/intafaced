import { describe, expect, it, vi } from 'vitest';
import { SESSION_SCOPES, issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createIdentityRouter } from './router.js';
import type { AuthService } from './auth/auth-service.js';
import type { RankService } from './rank/rank-service.js';
import { HandleLookupLimiter } from './handle-lookup.js';

const authConfig = {
  secret: 'an-identity-router-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const ME = '11111111-1111-4111-8111-111111111111';
const FRIEND = '22222222-2222-4222-8222-222222222222';
const HIDDEN = '33333333-3333-4333-8333-333333333333';
const SESSION = '44444444-4444-4444-8444-444444444444';

const OTHER_SESSION = '77777777-7777-4777-8777-777777777777';

async function ctx(
  opts: { anonymous?: boolean; userId?: string; apiKeyId?: string; sessionId?: string; scopes?: readonly string[] } = {},
): Promise<Context> {
  if (opts.anonymous) return { principal: null, service: null, region: 'DE', requestId: 'req-1' };
  const { token } = await issueAccessToken(
    {
      userId: opts.userId ?? ME,
      sessionId: opts.sessionId ?? SESSION,
      scopes: [...(opts.scopes ?? SESSION_SCOPES)],
      tier: 'none',
      mfa: true,
      ...(opts.apiKeyId ? { apiKeyId: opts.apiKeyId } : {}),
    },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-1' };
}

const users = new Map([
  ['luffy', { userId: FRIEND, handle: 'Luffy', discoverable: true }],
  ['me_self', { userId: ME, handle: 'Me_Self', discoverable: true }],
  ['hidden_one', { userId: HIDDEN, handle: 'Hidden_One', discoverable: false }],
]);

function setup(limiter?: HandleLookupLimiter) {
  const findActiveByHandle = vi.fn(async (handle: string) => users.get(handle.toLowerCase()) ?? null);
  const handleOf = vi.fn(async (userId: string) => (userId === ME ? 'Me_Self' : null));
  const selfView = vi.fn(async (userId: string) => (userId === ME ? { handle: 'Me_Self', emailVerified: false } : null));
  const auth = { findActiveByHandle, handleOf, selfView } as unknown as AuthService;
  const router = createIdentityRouter(auth, {} as RankService, {
    registrationOpen: true,
    ...(limiter ? { handleLookupLimiter: limiter } : {}),
  });
  return { router, findActiveByHandle, handleOf };
}

describe('identity.users.resolveHandle', () => {








  it('shares one budget across every session of the same person (#4688 follow-up)', async () => {
    const { router } = setup(new HandleLookupLimiter({ max: 3, windowMs: 60_000 }, () => 5));
    const first = router.createCaller(await ctx());
    const second = router.createCaller(await ctx({ sessionId: OTHER_SESSION }));
    await first.users.resolveHandle({ handle: 'nobodyhere' });
    await first.users.resolveHandle({ handle: 'nobodyhere' });
    await second.users.resolveHandle({ handle: 'nobodyhere' });
    await expect(second.users.resolveHandle({ handle: 'luffy' })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
    await expect(first.users.resolveHandle({ handle: 'luffy' })).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  });

  it('refuses a token without identity:read (the svc-ws recovery token is trade:read only) before reading or counting', async () => {
    const limiter = new HandleLookupLimiter({ max: 1, windowMs: 60_000 }, () => 5);
    const take = vi.spyOn(limiter, 'tryTake');
    const findActiveByHandle = vi.fn(async () => users.get('luffy')!);
    const payeeCardOf = vi.fn(async () => ({ name: 'Luffy', memberSince: '2026-03', discoverable: true }));
    const searchPayee = vi.fn(async () => ({ userId: FRIEND, handle: 'Luffy' }));
    const auth = { findActiveByHandle, payeeCardOf, searchPayee } as unknown as AuthService;
    const router = createIdentityRouter(auth, {} as RankService, { registrationOpen: true, handleLookupLimiter: limiter });
    const narrow = router.createCaller(await ctx({ scopes: ['trade:read'] }));

    await expect(narrow.users.resolveHandle({ handle: 'luffy' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(narrow.users.payeeCard({ userId: FRIEND })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(narrow.users.searchPayees({ email: 'luffy@example.com' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(findActiveByHandle).not.toHaveBeenCalled();
    expect(payeeCardOf).not.toHaveBeenCalled();
    expect(searchPayee).not.toHaveBeenCalled();
    expect(take).not.toHaveBeenCalled();

    const session = router.createCaller(await ctx());
    expect(await session.users.resolveHandle({ handle: 'luffy' })).toEqual({ found: true, userId: FRIEND, handle: 'Luffy', self: false });
  });

});



describe('identity.users.payeeCard (J-pay-01 #2)', () => {
  const cards = new Map([
    [FRIEND, { name: 'Monkey D. Luffy', memberSince: '2026-03', discoverable: true }],
    [HIDDEN, { name: 'Hidden', memberSince: '2026-01', discoverable: false }],
  ]);
  function cardSetup() {
    const payeeCardOf = vi.fn(async (userId: string) => cards.get(userId) ?? null);
    const auth = { payeeCardOf } as unknown as AuthService;
    return { router: createIdentityRouter(auth, {} as RankService, { registrationOpen: true }), payeeCardOf };
  }

  it('answers exactly the chosen name and the month joined for a findable account, never more', async () => {
    const api = cardSetup().router.createCaller(await ctx());
    const card = await api.users.payeeCard({ userId: FRIEND });
    expect(card).toEqual({ found: true, name: 'Monkey D. Luffy', memberSince: '2026-03' });
  });

  it('answers an unknown account and one that is not findable the same, except to its owner', async () => {
    const api = cardSetup().router.createCaller(await ctx());
    expect(await api.users.payeeCard({ userId: '66666666-6666-4666-8666-666666666666' })).toEqual({ found: false });
    expect(await api.users.payeeCard({ userId: HIDDEN })).toEqual({ found: false });
    const owner = cardSetup().router.createCaller(await ctx({ userId: HIDDEN }));
    expect(await owner.users.payeeCard({ userId: HIDDEN })).toEqual({ found: true, name: 'Hidden', memberSince: '2026-01' });
  });

  it('refuses an anonymous caller and an API key before reading anything', async () => {
    const { router, payeeCardOf } = cardSetup();
    await expect(router.createCaller(await ctx({ anonymous: true })).users.payeeCard({ userId: FRIEND })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(
      router.createCaller(await ctx({ apiKeyId: '55555555-5555-4555-8555-555555555555' })).users.payeeCard({ userId: FRIEND }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(payeeCardOf).not.toHaveBeenCalled();
  });
});
