import { describe, expect, it } from 'vitest';
import { asAssetId } from '@intafaced/contracts/asset-id';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import { recipePosterOver } from '@intafaced/ledger-client/post-recipe';
import { OPS_IDEMPOTENCY_CONFLICT } from '../codes.js';
import { StaffHoldDesk, type StaffHoldLedger } from './desk.js';
import { MemoryStaffHoldStore } from './store.js';

const FOUNDER = '11111111-1111-4111-8111-111111111111';
const CUSTOMER = '55555555-5555-4555-8555-555555555555';

describe('staff hold place idempotency on expiresInHours', () => {
  it('refuses ops.idempotency_conflict when reusing a key with a different non-null expiresInHours', async () => {
    const book = new MemoryLedger();
    await book.post(
      recipes.deposit({ userId: CUSTOMER, assetId: 'USD', amount: parseAmount('100'), rail: 'bank-sandbox', railRef: 'dep-1' }),
    );
    const ledger: StaffHoldLedger = {
      postRecipe: (call) => recipePosterOver(book).postRecipe(call),
      async findByKey(key) {
        const tx = await book.getTxByKey(key);
        return tx ? { txId: tx.id, module: tx.module, reason: tx.reason } : null;
      },
    };
    const desk = new StaffHoldDesk({
      store: new MemoryStaffHoldStore(),
      ledger,
      approvals: undefined,
      settings: { confirmAccount: 'held-funds', expiryMaxHours: 24 },
      now: () => new Date('2026-10-24T08:00:00.000Z'),
    });

    const base = {
      userId: CUSTOMER,
      assetId: asAssetId('USD'),
      amount: '40.00',
      reason: 'suspected account takeover',
      idempotencyKey: 'console:place:0001',
    };
    await desk.place(FOUNDER, { ...base, expiresInHours: 2 });

    const refused = await desk.place(FOUNDER, { ...base, expiresInHours: 12 }).then(
      (result) => result,
      (error: unknown) => error,
    );
    expect(refused).toMatchObject({ code: OPS_IDEMPOTENCY_CONFLICT });
  });
});
