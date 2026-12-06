import { describe, expect, it } from 'vitest';
import { SupportService } from './support-service.js';

/**
 * A lead's assign moves an open ticket to pending, so it writes the
 * status_changed row a claim writes for the same move (README: every state
 * change writes its own row). A reassign of a pending ticket changes no status
 * and writes none.
 */

const USER = '11111111-1111-4111-8111-111111111111';
const LEAD = '33333333-3333-4333-8333-333333333333';
const AGENT = '44444444-4444-4444-8444-444444444444';

async function desk() {
  const svc = new SupportService();
  await svc.appointStaff({ actorId: LEAD, userId: LEAD, role: 'lead', idempotencyKey: 'lead-1' });
  await svc.appointStaff({ actorId: LEAD, userId: AGENT, role: 'agent', idempotencyKey: 'agent-1' });
  const opened = await svc.createTicket({ userId: USER, category: 'account', subject: 'Need help', body: 'Body' });
  return { svc, opened };
}

describe('assignTo records the status move it causes', () => {
  it('writes status_changed open -> pending alongside assigned', async () => {
    const { svc, opened } = await desk();
    expect(opened.status).toBe('open');
    const assigned = await svc.assignTo({ operatorId: LEAD, assigneeId: AGENT, ticketId: opened.id, idempotencyKey: 'assign-1' });
    expect(assigned.status).toBe('pending');

    const events = await svc.listTicketEvents({ userId: LEAD, ticketId: opened.id, asOperator: true, limit: 50 });
    expect(events.map((e) => e.kind)).toEqual(['opened', 'assigned', 'status_changed']);
    expect(events[2]).toMatchObject({ actorId: LEAD, actorRole: 'operator', fromStatus: 'open', toStatus: 'pending' });
  });

  it('a reassign of a pending ticket writes no status_changed row', async () => {
    const { svc, opened } = await desk();
    await svc.assignTo({ operatorId: LEAD, assigneeId: AGENT, ticketId: opened.id, idempotencyKey: 'assign-1' });
    await svc.assignTo({ operatorId: LEAD, assigneeId: LEAD, ticketId: opened.id, idempotencyKey: 'assign-2' });
    const events = await svc.listTicketEvents({ userId: LEAD, ticketId: opened.id, asOperator: true, limit: 50 });
    expect(events.map((e) => e.kind)).toEqual(['opened', 'assigned', 'status_changed', 'assigned']);
  });
});
