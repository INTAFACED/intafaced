import { describe, expect, it } from 'vitest';
import { deleteCheck, deleteResult } from './sub-account-delete';

describe('sub-account delete', () => {
  it('reads the answers strictly', () => {
    expect(deleteCheck.safeParse({ blockers: [{ code: 'open_order', count: 2 }], balances: [] }).success).toBe(true);
    expect(deleteCheck.safeParse({ blockers: [] }).success).toBe(false);
    expect(deleteResult.safeParse({ deleted: true, changed: false }).success).toBe(true);
    expect(deleteResult.safeParse({ deleted: false, changed: false }).success).toBe(false);
  });
});
