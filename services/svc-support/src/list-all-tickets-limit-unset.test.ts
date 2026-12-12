import { describe, expect, it } from 'vitest';
import { LIST_ALL_LIMIT_UNSET, SupportError, SupportService, assertListAllTicketsLimit } from './support-service.js';
import { userCopy } from './user-copy.js';
import { callerAs } from './testing/router-caller.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OPERATOR = '33333333-3333-4333-8333-333333333333';

describe('listAll limit unset refuse', () => {
  it('assertListAllTicketsLimit refuses blank / NaN / 0 — never invents 100', () => {
    expect(() => assertListAllTicketsLimit(undefined)).toThrow(SupportError);
    expect(() => assertListAllTicketsLimit(Number.NaN)).toThrow(SupportError);
    expect(() => assertListAllTicketsLimit(0)).toThrow(SupportError);
    try {
      assertListAllTicketsLimit(undefined);
      throw new Error('expected refuse');
    } catch (e) {
      expect(e).toBeInstanceOf(SupportError);
      expect((e as SupportError).code).toBe(LIST_ALL_LIMIT_UNSET);
      expect((e as SupportError).message).not.toMatch(/100-row|default 100/i);
      expect(userCopy((e as SupportError).code)).toBe(LIST_ALL_LIMIT_UNSET);
      expect(userCopy((e as SupportError).code)).not.toMatch(/100-row|default 100/i);
    }
  });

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
