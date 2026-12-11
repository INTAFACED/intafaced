import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createSupportRouter } from './router.js';
import { MemorySupportStore } from './store.js';
import { withTestCommentCap } from './comment-cap.fixture.js';

/**
 * SP-tickets-07 — merge a duplicate request into the one that stays: messages and files move, the source ends closed with
 * its link, both trails get a merge row, a replay moves nothing twice, and a resolved, closed, foreign or same request is
 * refused with its typed code.
 */

const authConfig = {
  secret: 'a-support-merge-test-secret-long-enough-12345',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const USER = '11111111-1111-4111-8111-111111111111';
const LEAD = '33333333-3333-4333-8333-333333333333';
const SESSION = '66666666-6666-4666-8666-666666666666';

async function ctx(userId: string, scopes: string[]): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-merge' };
}

async function desk() {
  const store = new MemorySupportStore();
  const support = withTestCommentCap(store);
  const router = createSupportRouter(support);
  const lead = router.createCaller(await ctx(LEAD, ['support:ops']));
  const customer = router.createCaller(await ctx(USER, ['support:read', 'support:write']));
  const make = async (userId: string, n: number) =>
    (await support.createTicket({ userId, category: 'account', subject: `Request ${n}`, body: `Body ${n}` })).id;
  return { store, support, lead, customer, make };
}

describe('merge duplicate requests', () => {
  it('refuses merging a request with a money_request case file with support.settle.refused, and leaves it open (#10353)', async () => {
    const { store, support, lead, make } = await desk();
    const [src, win] = [await make(USER, 1), await make(USER, 2)] as [string, string];
    await support.escalate({
      operatorId: LEAD,
      ticketId: src,
      reason: 'money_request',
      summary: 'Customer asked for a payout.',
      citedArticleIds: ['kb-deposit-withdraw-honest'],
    });
    const before = (await store.listEvents(src)).length;
    await expect(lead.mergeTickets({ sourceId: src, survivorId: win, reason: 'dup' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringContaining('support.settle.refused'),
    });
    expect((await support.getTicket({ userId: USER, ticketId: src })).status).not.toBe('closed');
    expect(await store.findMergeBySource(src)).toBeNull();
    expect(await store.listEvents(src)).toHaveLength(before);
    expect(await store.listEvents(win)).toHaveLength(1);
  });
});
