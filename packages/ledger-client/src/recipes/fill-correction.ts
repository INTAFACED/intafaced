import type { Amount } from '../money.js';
import type { EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { houseFees, userAvailable } from '../accounts.js';

export interface TradeFillFeeCorrectionInput {
  fillId: string;
  correctionId: string;
  userId: string;
  assetId: string;
  difference: Amount;
}

const debit = (account: ReturnType<typeof userAvailable> | ReturnType<typeof houseFees>, amount: Amount): EntryInput => ({
  account,
  direction: 'debit',
  amount,
});
const credit = (account: ReturnType<typeof userAvailable> | ReturnType<typeof houseFees>, amount: Amount): EntryInput => ({
  account,
  direction: 'credit',
  amount,
});

export function tradeFillFeeCorrection(input: TradeFillFeeCorrectionInput): PostRequest {
  if (input.difference <= 0n) throw new InvalidEntryError('fee correction difference must be positive');
  const fillId = input.fillId?.trim() ?? '';
  const correctionId = input.correctionId?.trim() ?? '';
  if (!fillId) throw new InvalidEntryError('fillId is required');
  if (!correctionId) throw new InvalidEntryError('A fee correction is a new key');
  if (!input.userId?.trim()) throw new InvalidEntryError('userId is required');
  if (!input.assetId?.trim()) throw new InvalidEntryError('assetId is required');

  const idempotencyKey = `trade.fill.fee.correction:${fillId}:${correctionId}`;
  if (idempotencyKey === `trade.fill:${fillId}`) {
    throw new InvalidEntryError('A fee correction is a new key');
  }

  return {
    idempotencyKey,
    module: 'trade',
    reason: 'trade.fill.fee.correction',
    meta: { fillId, correctionId },
    entries: [
      credit(houseFees('trade', input.assetId), input.difference),
      debit(userAvailable(input.userId, input.assetId), input.difference),
    ],
  };
}

export function refusePostedFillPriceEdit(_input: { fillId: string; price?: Amount; qty?: Amount }): never {
  throw new InvalidEntryError('A posted fill price or quantity cannot be changed in place');
}
