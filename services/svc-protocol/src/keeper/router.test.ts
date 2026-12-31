import { SCOPES } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts/trpc';
import { beforeEach, expect, it, vi } from 'vitest';
import { createProtectedAccountRouter, NO_PROTECTED_ACCOUNTS } from './router.js';

const ANNA = 'aaaaaaaa-1111-4111-8111-111111111111';
const CHAIN = 84_532;
const [WALLET, ACCOUNT] = [`0x${'11'.repeat(20)}`, `0x${'22'.repeat(20)}`] as const;
const signedIn: Context = {
  principal: {
    sub: ANNA,
    userId: ANNA,
    sid: '33333333-3333-4333-8333-333333333333',
    scopes: [...SCOPES],
    tier: 'full',
    mfa: true,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
  },
  service: null,
  region: 'DE',
  requestId: 'fee',
};
const log: string[] = [];
const used = vi.fn(async (_: string): Promise<void> => undefined);
const { use } = NO_PROTECTED_ACCOUNTS;
const caller = createProtectedAccountRouter({
  ...NO_PROTECTED_ACCOUNTS,
  used,
  use: {
    ...use,
    look: async () => (log.push('looked at'), Promise.reject(new Error('there is none'))),
    check: async () => (log.push('tried'), { is: 'refused', why: 'unknown' } as const),
  },
  fill: async () => (log.push('dollars'), { holds: '3000' }),
}).createCaller(signedIn);
const check = () => caller.check({ chainId: CHAIN, from: WALLET, data: '0x' });
beforeEach(() => {
  log.length = 0;
  used.mockReset().mockImplementation(async (who) => {
    await new Promise((done) => setImmediate(done));
    log.push(`coins for ${who}`);
  });
});

// Catches: somebody new whose first page is gone a moment after they came, because coins for a fee they never pay lie in their wallet (1 Jan 2027).
it('gives nobody coins for only opening the app', async () => {
  expect(await caller.followed()).toEqual({ accounts: [] });
  expect(await caller.where()).toEqual({ places: [] });
  expect(used).not.toHaveBeenCalled();
});

// Catches: the first thing somebody does with protected money, refused because their wallet can't pay for it yet.
it('gives them to whoever uses it, before it looks whether they can pay', async () => {
  await check();
  await caller.fill({ chainId: CHAIN, wallet: WALLET });
  expect(log).toEqual([`coins for ${ANNA}`, 'tried', `coins for ${ANNA}`, 'dollars']);
  // A page with an account on it is read again and again, and waits for nothing.
  log.length = 0;
  await expect(caller.look({ chainId: CHAIN, account: ACCOUNT, tokens: [] })).rejects.toThrow();
  await vi.waitFor(() => expect(log).toEqual(['looked at', `coins for ${ANNA}`]));
});

// Catches: a stop that is held up by the coins for its fee.
it('goes on without them when they fail or take long', async () => {
  used.mockRejectedValueOnce(new Error('the node is away'));
  await check();
  used.mockReturnValueOnce(new Promise<void>(() => undefined));
  const began = Date.now();
  await check();
  expect(Date.now() - began).toBeLessThan(3_000);
  expect(log).toEqual(['tried', 'tried']);
});
