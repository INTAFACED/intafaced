import { describe, expect, it } from 'vitest';
import { deleteCheck, deleteResult, deleteStepUp } from './sub-account-delete';

describe('sub-account delete', () => {
  it('begins a step-up bound to the sub-account id and the request id', () => {
    expect(deleteStepUp('s1', 'r1')).toEqual({
      scope: 'identity.step_up.sub_account_delete',
      purpose: 'account.subAccount.delete',
      target: 's1',
      fields: { subAccountId: 's1', clientRequestId: 'r1' },
    });
  });

  it('reads the answers strictly', () => {
    expect(deleteCheck.safeParse({ blockers: [{ code: 'open_order', count: 2 }], balances: [] }).success).toBe(true);
    expect(deleteCheck.safeParse({ blockers: [] }).success).toBe(false);
    expect(deleteResult.safeParse({ deleted: true, changed: false }).success).toBe(true);
    expect(deleteResult.safeParse({ deleted: false, changed: false }).success).toBe(false);
  });
});
