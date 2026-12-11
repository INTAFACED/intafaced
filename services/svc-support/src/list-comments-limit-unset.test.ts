import { describe, expect, it } from 'vitest';
import { LIST_COMMENTS_LIMIT_UNSET } from './support-service.js';
import { userCopy } from './user-copy.js';
import { withTestCommentCap } from './comment-cap.fixture.js';
import { callerAs } from './testing/router-caller.js';

const USER = '11111111-1111-4111-8111-111111111111';

describe('listComments limit unset refuse', () => {



  it('the listComments door refuses an omitted limit by name and pages an explicit one; it never dumps the thread', async () => {
    const svc = withTestCommentCap();
    const ticket = await svc.createTicket({ userId: USER, category: 'other', subject: 'S', body: 'B' });
    for (const body of ['c0', 'c1', 'c2']) await svc.comment({ userId: USER, ticketId: ticket.id, body });
    const me = await callerAs(svc, USER, ['support:read', 'support:write']);
    await expect(me.listComments({ ticketId: ticket.id })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: userCopy(LIST_COMMENTS_LIMIT_UNSET),
    });
    expect(await me.listComments({ ticketId: ticket.id, limit: 100 })).toHaveLength(3);
    const one = await me.listComments({ ticketId: ticket.id, limit: 1 });
    expect(one.map((c) => c.body)).toEqual(['c0']);
  });
});
