import { describe, expect, it } from 'vitest';
import {
  SUPPORT_OWNED_RECORD_KINDS,
  supportRecordOwnershipInputSchema,
  supportRecordOwnershipResultSchema,
} from './support-record-ownership.js';

const input = { kind: 'withdrawal', recordId: '11111111-1111-4111-8111-111111111111', userId: '22222222-2222-4222-8222-222222222222' };

describe('support record ownership door', () => {
  it('asks about a withdrawal or a deposit by its id, for one customer', () => {
    expect(SUPPORT_OWNED_RECORD_KINDS).toEqual(['withdrawal', 'deposit']);
    expect(supportRecordOwnershipInputSchema.parse(input)).toEqual(input);
    expect(supportRecordOwnershipInputSchema.safeParse({ ...input, kind: 'deposit' }).success).toBe(true);
    expect(supportRecordOwnershipInputSchema.safeParse({ ...input, kind: 'order' }).success).toBe(false);
    expect(supportRecordOwnershipInputSchema.safeParse({ ...input, recordId: 'w-1' }).success).toBe(false);
    expect(supportRecordOwnershipInputSchema.safeParse({ ...input, userId: '' }).success).toBe(false);
    const { userId: _userId, ...noUser } = input;
    expect(supportRecordOwnershipInputSchema.safeParse(noUser).success).toBe(false);
    expect(supportRecordOwnershipInputSchema.safeParse({ ...input, amount: '1' }).success).toBe(false);
  });

  it('answers one boolean and nothing else: no amount, status or owner can ride along', () => {
    expect(supportRecordOwnershipResultSchema.parse({ owned: false })).toEqual({ owned: false });
    expect(supportRecordOwnershipResultSchema.safeParse({ owned: true, amount: '10' }).success).toBe(false);
    expect(supportRecordOwnershipResultSchema.safeParse({ owned: true, userId: input.userId }).success).toBe(false);
    expect(supportRecordOwnershipResultSchema.safeParse({ owned: 'yes' }).success).toBe(false);
  });
});
