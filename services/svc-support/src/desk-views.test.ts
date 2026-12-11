import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { MemoryViewBook, type ViewCaps } from './desk-views.js';
import { createSupportRouter } from './router.js';
import { SupportService } from './support-service.js';

/** SP-desk-01 — saved views, filters, sort and search. The queue screen already calls listQueue. */

const authConfig = {
  secret: 'a-support-desk-views-test-secret-long-enough-xx',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const LEAD = '33333333-3333-4333-8333-333333333333';
const AGENT = '44444444-4444-4444-8444-444444444444';
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const SESSION = '66666666-6666-4666-8666-666666666666';

async function ctx(userId: string | null, scopes: string[]): Promise<Context> {
  if (userId === null) return { principal: null, service: null, region: 'DE', requestId: 'req-views' };
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-views' };
}

function service(caps: ViewCaps) {
  return new SupportService(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    undefined,
    [],
    undefined,
    undefined,
    undefined,
    undefined,
    null,
    undefined,
    null,
    new MemoryViewBook(caps),
  );
}

async function desk(caps: ViewCaps = { personal: 2, shared: 2 }) {
  const support = service(caps);
  const router = createSupportRouter(support, undefined, undefined, support);
  const as = async (userId: string | null, scopes = ['support:ops', 'support:read']) => router.createCaller(await ctx(userId, scopes));
  const lead = await as(LEAD);
  await lead.staffAppoint({ userId: LEAD, role: 'lead', idempotencyKey: 'appoint-lead-views' });
  await lead.staffAppoint({ userId: AGENT, role: 'agent', idempotencyKey: 'appoint-agent-views' });
  const ticket = (userId: string, subject: string, body = 'Please help with this request') =>
    support.createTicket({ userId, category: 'account', subject, body });
  return { support, as, lead, ticket };
}

describe('saved views (SP-desk-01)', () => {
  it('matches a category and refuses one the desk does not offer (J-support-public-10 #2)', async () => {
    const d = await desk();
    const trading = await d.support.createTicket({ userId: CUSTOMER, category: 'trading', subject: 'Order stuck', body: 'Please help' });
    await d.ticket(CUSTOMER, 'Account question');
    const queue = await d.lead.listQueue({ limit: 20, filter: { field: 'category', op: 'eq', value: 'trading' } });
    expect(queue.status === 'ok' && queue.entries.map((row) => row.ticketId)).toEqual([trading.id]);
    await expect(d.lead.listQueue({ limit: 20, filter: { field: 'category', op: 'eq', value: 'refunds' } })).rejects.toMatchObject({
      message: 'support.filter_invalid',
    });
    await expect(d.lead.listQueue({ limit: 20, filter: { field: 'category', op: 'eq', value: null } })).rejects.toMatchObject({
      message: 'support.filter_invalid',
    });
  });
});

describe('saved views: retries, stale tabs and dates (SP-desk-01 review)', () => {
  it('orders ascending by the actual queue score including recovery weight', async () => {
    const d = await desk();
    const recovery = await d.ticket(CUSTOMER, 'Order needs recovery');
    const withdrawal = await d.support.createTicket({
      userId: CUSTOMER,
      category: 'deposit_withdraw',
      subject: 'Withdrawal pending',
      body: 'Please check this request',
    });
    d.support.useRecoveryLinks(async () => new Set([recovery.id]));
    const queue = await d.lead.listQueue({ limit: 10, sort: { key: 'score', dir: 'asc' } });
    expect(queue).toMatchObject({
      status: 'ok',
      entries: [{ ticketId: withdrawal.id }, { ticketId: recovery.id }],
    });
  });
});
