import { describe, expect, it } from 'vitest';
import { LIST_ALL_LIMIT_UNSET, SupportService } from './support-service.js';
import { userCopy } from './user-copy.js';
import { callerAs } from './testing/router-caller.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OPERATOR = '33333333-3333-4333-8333-333333333333';

describe('listAll limit unset refuse', () => {



  it('the listAll door refuses an omitted limit by name and pages an explicit one; it never dumps the table', async () => {
    const svc = new SupportService();
    for (let i = 0; i < 3; i += 1) {
      await svc.createTicket({ userId: USER, category: 'other', subject: `S${i}`, body: 'B' });
    }
    const desk = await callerAs(svc, OPERATOR, ['support:ops', 'support:read', 'support:write']);
    for (const input of [undefined, {}]) {
      await expect(desk.listAll(input)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: userCopy(LIST_ALL_LIMIT_UNSET) });
    }
    expect(await desk.listAll({ limit: 100 })).toHaveLength(3);
    expect(await desk.listAll({ limit: 1 })).toHaveLength(1);
  });
});
