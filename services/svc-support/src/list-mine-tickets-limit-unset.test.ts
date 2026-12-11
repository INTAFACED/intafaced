import { describe, expect, it } from 'vitest';
import { LIST_MINE_LIMIT_UNSET, SupportService } from './support-service.js';
import { userCopy } from './user-copy.js';
import { callerAs } from './testing/router-caller.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

describe('listMine limit unset refuse', () => {



  it("the listMine door refuses an omitted limit by name and pages an explicit one of the caller's own tickets", async () => {
    const svc = new SupportService();
    for (let i = 0; i < 3; i += 1) {
      await svc.createTicket({ userId: USER, category: 'other', subject: `S${i}`, body: 'B' });
    }
    await svc.createTicket({ userId: OTHER, category: 'other', subject: 'Not mine', body: 'B' });
    const me = await callerAs(svc, USER, ['support:read', 'support:write']);
    for (const input of [undefined, {}]) {
      await expect(me.listMine(input)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: userCopy(LIST_MINE_LIMIT_UNSET) });
    }
    expect(await me.listMine({ limit: 100 })).toHaveLength(3);
    expect(await me.listMine({ limit: 1 })).toHaveLength(1);
  });
});
