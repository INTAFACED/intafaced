import { railBoundary, userAvailable, userHold } from '../accounts.js';
import type { Amount } from '../money.js';
import type { PostRequest } from '../types.js';

interface Moved {
  readonly userId: string;
  readonly assetId: string;
  readonly amount: Amount;
}

/**
 * Raw posts for the tests of the in-memory book itself: balance, no overdraft, paired locks, idempotency, hash chain.
 * No recipe makes them, and svc-ledger refuses every one of them because they touch a customer's account.
 */
export function rawFund(input: Moved & { readonly ref: string }): PostRequest {
  return {
    idempotencyKey: `test.fund:${input.ref}`,
    module: 'test',
    reason: 'test.fund',
    meta: { rail: 'test', ref: input.ref },
    entries: [
      { account: railBoundary('test', input.assetId), direction: 'credit', amount: input.amount },
      { account: userAvailable(input.userId, input.assetId), direction: 'debit', amount: input.amount },
    ],
  };
}

export function rawHold(input: Moved & { readonly orderId: string }): PostRequest {
  return {
    idempotencyKey: `test.hold:${input.orderId}`,
    module: 'test',
    reason: 'test.hold',
    entries: [
      { account: userAvailable(input.userId, input.assetId), direction: 'credit', amount: input.amount },
      { account: userHold(input.userId, input.assetId, `order:${input.orderId}`), direction: 'debit', amount: input.amount },
    ],
  };
}

export function rawRelease(input: Moved & { readonly orderId: string; readonly sequence?: number }): PostRequest {
  return {
    idempotencyKey: `test.release:${input.orderId}:${input.sequence ?? 0}`,
    module: 'test',
    reason: 'test.release',
    entries: [
      { account: userHold(input.userId, input.assetId, `order:${input.orderId}`), direction: 'credit', amount: input.amount },
      { account: userAvailable(input.userId, input.assetId), direction: 'debit', amount: input.amount },
    ],
  };
}
