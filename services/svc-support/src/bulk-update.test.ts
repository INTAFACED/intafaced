import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context, SupportBulkInput } from '@intafaced/contracts';
import { createSupportRouter } from './router.js';
import { SupportService } from './support-service.js';

/**
 * SP-tickets-07 — one change for several requests: each request is changed on its own and answers its own outcome, a
 * replayed batch changes nothing twice, and a blank or exceeded cap touches nothing.
 */

const authConfig = {
  secret: 'a-support-bulk-update-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};
const USER = '11111111-1111-4111-8111-111111111111';
const LEAD = '33333333-3333-4333-8333-333333333333';
const AGENT = '44444444-4444-4444-8444-444444444444';
const SESSION = '66666666-6666-4666-8666-666666666666';

async function ctx(userId: string, scopes: string[]): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-bulk' };
}

async function desk(cap: number | null = 5) {
  const support = new SupportService(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    cap,
  );
  const router = createSupportRouter(support);
  const lead = router.createCaller(await ctx(LEAD, ['support:ops']));
  const agent = router.createCaller(await ctx(AGENT, ['support:ops']));
  await lead.staffAppoint({ userId: LEAD, role: 'lead', idempotencyKey: 'appoint-lead-1' });
  await lead.staffAppoint({ userId: AGENT, role: 'agent', idempotencyKey: 'appoint-agent-1' });
  const make = async (n: number) =>
    (await support.createTicket({ userId: USER, category: 'account', subject: `Request ${n}`, body: `Body of request ${n}` })).id;
  return { support, router, lead, agent, make };
}

describe('a refused request in a replayed batch (#10357)', () => {
  it('answers the same typed refusal on replay, never support.idempotency_conflict', async () => {
    const { support, lead, make } = await desk();
    const [a, b] = [await make(1), await make(2)] as [string, string];
    await support.setStatus({ operatorId: LEAD, ticketId: b, status: 'closed' });
    const input: SupportBulkInput = { batchKey: 'batch-prio-replay', ticketIds: [a, b], change: { kind: 'priority', priority: 'high' } };
    const first = await lead.bulkUpdate(input);
    expect(first.results).toEqual([
      { ticketId: a, outcome: 'changed', code: null },
      { ticketId: b, outcome: 'refused', code: 'support.ticket_closed' },
    ]);
    const replay = await lead.bulkUpdate(input);
    expect(replay.results).toEqual(first.results);
  });

  it('judges a refused assignment afresh on retry with the same key', async () => {
    const { support, make } = await desk();
    const a = await make(1);
    const NEWCOMER = '77777777-7777-4777-8777-777777777777';
    // The assignee is not staff yet: refused, and the key is left free.
    await expect(
      support.assignTo({ operatorId: LEAD, assigneeId: NEWCOMER, ticketId: a, idempotencyKey: 'assign-retry-1' }),
    ).rejects.toMatchObject({ code: 'support.not_staff' });
    await expect(
      support.assignTo({ operatorId: LEAD, assigneeId: NEWCOMER, ticketId: a, idempotencyKey: 'assign-retry-1' }),
    ).rejects.toMatchObject({ code: 'support.not_staff' });
    await support.appointStaff({ actorId: LEAD, userId: NEWCOMER, role: 'agent', idempotencyKey: 'appoint-newcomer-1' });
    const assigned = await support.assignTo({ operatorId: LEAD, assigneeId: NEWCOMER, ticketId: a, idempotencyKey: 'assign-retry-1' });
    expect(assigned.assigneeId).toBe(NEWCOMER);
  });
});
