import { describe, expect, it } from 'vitest';
import { BANK_BUSINESS_PENDING } from '@intafaced/contracts/bank-business-procedures';
import { pendingApprovalsSchema } from './contracts';

describe('what the team reads return', () => {
  it("keeps who made and who decided a waiting payment through the record, so the room can tell yours from a teammate's (#9792)", () => {
    const waiting = {
      id: 'a',
      accountId: 'b',
      makerUserId: 'u1',
      checkerUserId: null,
      fromSpaceId: 'f',
      toSpaceId: 't',
      assetId: 'USDT',
      amount: '12.5',
      status: 'pending',
      transferId: null,
      holdLedgerTxId: null,
      ledgerTxId: null,
      createdAt: '2026-10-18T00:00:00Z',
      makerHandle: 'max',
      makerHandleReason: null,
      receiverOwnerHandle: 'zed',
      receiverOwnerHandleReason: null,
      receiverOwnerName: 'Zed Z',
    };
    // `api.call` reads the reply through the record first, then through the room's own schema.
    const viaRecord = BANK_BUSINESS_PENDING.output.parse([waiting]);
    expect(viaRecord[0]).toMatchObject({ makerUserId: 'u1', checkerUserId: null });
    expect(pendingApprovalsSchema.safeParse(viaRecord).success).toBe(true);
  });
});
