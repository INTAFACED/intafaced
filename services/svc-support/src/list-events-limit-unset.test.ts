import { describe, expect, it } from 'vitest';
import { LIST_EVENTS_LIMIT_UNSET, SupportError, SupportService, assertListEventsLimit } from './support-service.js';
import { userCopy } from './user-copy.js';
import { callerAs } from './testing/router-caller.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OP = '33333333-3333-4333-8333-333333333333';

describe('listTicketEvents limit unset refuse', () => {
  it('assertListEventsLimit refuses blank / NaN / 0 — never invents 100', () => {
    expect(() => assertListEventsLimit(undefined)).toThrow(SupportError);
    expect(() => assertListEventsLimit(Number.NaN)).toThrow(SupportError);
    expect(() => assertListEventsLimit(0)).toThrow(SupportError);
    try {
      assertListEventsLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(SupportError);
      expect((e as SupportError).code).toBe(LIST_EVENTS_LIMIT_UNSET);
      expect((e as SupportError).message).not.toMatch(/100-row|default 100/i);
      expect(userCopy((e as SupportError).code)).toBe(LIST_EVENTS_LIMIT_UNSET);
      expect(userCopy((e as SupportError).code)).not.toMatch(/100-row|default 100/i);
    }
  });

  it('the events door refuses an omitted limit by name and pages an explicit one; it never dumps the trail', async () => {
    const svc = new SupportService();
    const ticket = await svc.createTicket({ userId: USER, category: 'other', subject: 'S', body: 'B' });
    await svc.setStatus({ operatorId: OP, ticketId: ticket.id, status: 'pending' });
    await svc.setStatus({ operatorId: OP, ticketId: ticket.id, status: 'resolved' });
    const me = await callerAs(svc, USER, ['support:read', 'support:write']);
    await expect(me.events({ ticketId: ticket.id })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy(LIST_EVENTS_LIMIT_UNSET),
    });
    expect(await me.events({ ticketId: ticket.id, limit: 100 })).toHaveLength(3);
    const one = await me.events({ ticketId: ticket.id, limit: 1 });
    expect(one.map((e) => e.kind)).toEqual(['opened']);
  });
});
