import { describe, expect, it } from 'vitest';
import { SUPPORT_SEARCH_KB } from '@intafaced/contracts/support-customer-procedures';
import { LIST_KB_LIMIT_UNSET, SupportService } from './support-service.js';
import { userCopy } from './user-copy.js';
import { callerAs } from './testing/router-caller.js';

describe('searchKb limit unset refuse', () => {




  it('the searchKb door refuses an omitted limit by name and pages the hits after searching', async () => {
    expect(SUPPORT_SEARCH_KB.refusals['support.list_kb_limit_unset']).toBe('PRECONDITION_FAILED');
    expect(SUPPORT_SEARCH_KB.input.safeParse({ q: '' }).success).toBe(true);
    const svc = new SupportService();
    const staff = await callerAs(svc, '33333333-3333-4333-8333-333333333333', ['support:ops', 'support:read', 'support:write']);
    for (const input of [undefined, { q: '' }, { q: 'account' }]) {
      await expect(staff.searchKb(input)).rejects.toMatchObject({ code: 'PRECONDITION_FAILED', message: userCopy(LIST_KB_LIMIT_UNSET) });
    }
    expect((await staff.searchKb({ q: 'account', limit: 100 })).some((a) => a.id === 'kb-account-access')).toBe(true);
    const all = await staff.searchKb({ q: '', limit: 100 });
    expect(all.length).toBeGreaterThan(1);
    expect(await staff.searchKb({ q: '', limit: 1 })).toEqual(all.slice(0, 1));
    expect(await staff.searchKb({ q: '', limit: 2 })).toEqual(await svc.listKb({ limit: 2 }));
  });
});
