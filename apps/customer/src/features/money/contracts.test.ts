import { describe, expect, it } from 'vitest';
import { BANK_BUSINESS_PENDING, BANK_BUSINESS_RESOLVE_RECIPIENT_SPACE } from '@intafaced/contracts/bank-business-procedures';
import { cardSchema, pendingApprovalsSchema } from './contracts';

const card = {
  id: '7d0a2cd4-6a46-4f6b-9d8f-0d5f27ec7b11',
  assetId: 'USDT',
  settlementAssetId: 'USDT',
  issuer: 'card-sim',
  simulated: true,
  panTail: '4242',
  status: 'active',
  cashbackBps: 0,
  perAuthorizationLimit: '250.5',
  dailyLimit: null,
  monthlyLimit: '5000',
  cashLimit: null,
  online: true,
  contactless: true,
  atm: false,
  abroad: true,
  cardType: 'physical',
  shippingAddress: { name: 'Ada', line1: '1 High St', line2: null, city: 'London', region: null, postalCode: 'N1 9GU', country: 'GB' },
};

describe('what the card service returns', () => {
  it('refuses a card reply that leaves out its limits or channels, rather than inventing them', () => {
    const { dailyLimit: _daily, ...noLimit } = card;
    expect(cardSchema.safeParse(noLimit).success).toBe(false);
    const { atm: _atm, ...noChannel } = card;
    expect(cardSchema.safeParse(noChannel).success).toBe(false);
    expect(cardSchema.safeParse({ ...card, perAuthorizationLimit: 250.5 }).success).toBe(false);
    expect(cardSchema.safeParse({ ...card, dailyLimit: 1000 }).success).toBe(false);
  });
});

describe('what the team reads return', () => {
  it('reads a recipient lookup as found with an account, found without one, or not found', () => {
    const read = BANK_BUSINESS_RESOLVE_RECIPIENT_SPACE.output;
    expect(read.parse({ found: false })).toEqual({ found: false });
    expect(read.parse({ found: true, handle: 'ada', assetId: 'USDT', spaceId: null })).toMatchObject({ spaceId: null });
    expect(read.safeParse({ found: true, handle: 'ada', assetId: 'USDT', spaceId: 'not-a-uuid' }).success).toBe(false);
  });
  it('names the people on a waiting payment where the bank could, and says where it could not', () => {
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
      makerHandle: null,
      makerHandleReason: 'handle_unresolved',
      receiverOwnerHandle: 'zed',
      receiverOwnerHandleReason: null,
      receiverOwnerName: 'Zed Z',
    };
    expect(pendingApprovalsSchema.parse([waiting])[0]).toMatchObject({
      receiverOwnerHandle: 'zed',
      makerHandleReason: 'handle_unresolved',
    });
  });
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
    const viaRecord = BANK_BUSINESS_PENDING.output.parse([waiting]);
    expect(viaRecord[0]).toMatchObject({ makerUserId: 'u1', checkerUserId: null });
    expect(pendingApprovalsSchema.safeParse(viaRecord).success).toBe(true);
  });
});

