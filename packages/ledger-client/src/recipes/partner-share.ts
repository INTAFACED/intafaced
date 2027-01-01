import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError } from '../types.js';
import { houseFees } from '../accounts.js';
import { partnerFeeReceivableAccount } from './partner-fee.js';

const KEY_MAX = 200;
const MODULE = /^[a-z0-9][a-z0-9_-]*$/;
const REF = /^[^\s:]{1,128}$/;

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

interface PartnerShare {
  /** Where the money lies until it is settled: the partner that holds it for us. */
  readonly partnerId: string;
  readonly module: string;
  readonly assetId: string;
  /** To the last unit, as it was agreed with who paid. Nothing is worked out again here. */
  readonly amount: Amount;
}
export interface PartnerShareEarnInput extends PartnerShare {
  /** The payment, by the number its partner knows it by. */
  readonly paymentId: string;
}
export interface PartnerShareReturnInput extends PartnerShareEarnInput {
  /** The refund, by the number its partner knows it by. */
  readonly refundId: string;
}

export const earnedPartnerShareKey = (partnerId: string, paymentId: string): string => `partner-share:earned:${partnerId}:${paymentId}`;
export const returnedPartnerShareKey = (partnerId: string, refundId: string): string => `partner-share:returned:${partnerId}:${refundId}`;

function checked({ module, amount }: PartnerShare, refs: readonly (readonly [string, string])[], key: string): string {
  if (typeof module !== 'string' || !MODULE.test(module)) throw new InvalidEntryError("module must be a lower-case id with no ':' or '.'");
  for (const [name, value] of refs)
    if (typeof value !== 'string' || !REF.test(value))
      throw new InvalidEntryError(`${name} must be an id of at most 128 characters with no spaces or colons`);
  if (typeof amount !== 'bigint' || amount <= 0n) throw new InvalidEntryError('our part must be positive');
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return key;
}

/** Our part of one payment that a partner carried out. It lies there until the partner settles it (`partnerFeeSettle`). */
export function partnerShareEarn(input: PartnerShareEarnInput): PostRequest {
  const { partnerId, module, paymentId, assetId, amount } = input;
  const owed = partnerFeeReceivableAccount(partnerId, assetId);
  return {
    idempotencyKey: checked(input, [['paymentId', paymentId]], earnedPartnerShareKey(partnerId, paymentId)),
    module,
    reason: 'partner_share.earned',
    meta: { partnerId, paymentId },
    entries: [debit(houseFees(module, assetId), amount), credit(owed, amount)],
  };
}

/** What of our part goes back with one refund of that payment. */
export function partnerShareReturn(input: PartnerShareReturnInput): PostRequest {
  const { partnerId, module, paymentId, refundId, assetId, amount } = input;
  const owed = partnerFeeReceivableAccount(partnerId, assetId);
  return {
    idempotencyKey: checked(
      input,
      [
        ['paymentId', paymentId],
        ['refundId', refundId],
      ],
      returnedPartnerShareKey(partnerId, refundId),
    ),
    module,
    reason: 'partner_share.returned',
    meta: { partnerId, paymentId, refundId },
    entries: [debit(owed, amount), credit(houseFees(module, assetId), amount)],
  };
}
