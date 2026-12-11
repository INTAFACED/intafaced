import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createSupportRouter } from './router.js';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { MemoryLifecycleBook } from './ticket-lifecycle.js';

/**
 * A comment sent from code (SP-api-01, J-support-public-09 #4 and #5): the same client request id twice is one comment,
 * and the owner's cap on a requester's comments per request refuses at the cap and, while blank, refuses every one.
 */

const authConfig = {
  secret: 'a-support-comment-key-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const AGENT = '44444444-4444-4444-8444-444444444444';
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const SESSION = '66666666-6666-4666-8666-666666666666';

async function ctx(userId: string, scopes: string[]): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-comment-key' };
}

function desk(cap: number | null, store = new MemorySupportStore(), lifecycle = new MemoryLifecycleBook()) {
  const support = new SupportService(
    store,
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    undefined,
    [],
    undefined,
    lifecycle,
    undefined,
    undefined,
    null,
    undefined,
    cap,
  );
  const router = createSupportRouter(support);
  const customer = async () => router.createCaller(await ctx(CUSTOMER, ['support:read', 'support:write']));
  const agent = async () => router.createCaller(await ctx(AGENT, ['support:ops', 'support:read', 'support:write']));
  const ticket = () => support.createTicket({ userId: CUSTOMER, category: 'account', subject: 'TEST help', body: 'TEST body' });
  return { support, store, lifecycle, customer, agent, ticket };
}

describe('a comment with a client request id', () => {
  it('replayed once the request is at its cap still answers the first comment, and moves nothing again', async () => {
    const { customer, agent, lifecycle, ticket } = desk(1);
    const t = await ticket();
    const me = await customer();
    const first = await me.comment({ ticketId: t.id, body: 'TEST last one', clientRequestId: 'bot:comment:3' });
    // The team answers, so the request now waits on the customer; a replay must not hand it back to the team.
    await (await agent()).comment({ ticketId: t.id, body: 'TEST answer' });
    const waiting = await lifecycle.get(t.id);
    expect(await me.comment({ ticketId: t.id, body: 'TEST last one', clientRequestId: 'bot:comment:3' })).toEqual(first);
    expect(await lifecycle.get(t.id)).toEqual(waiting);
  });
});
