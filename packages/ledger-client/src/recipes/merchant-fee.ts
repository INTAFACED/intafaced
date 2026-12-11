import type { Amount } from '../money.js';
import { formatAmount, mulBps } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, LedgerError, isValidOwnerId } from '../types.js';
import { chargeReceivable, houseFees } from '../accounts.js';

const KEY_MAX = 200;
const MAX_BPS = 10_000;

const MODULE_ID = /^[a-z0-9][a-z0-9_-]*$/;
const REF = /^[^\s:]{1,128}$/;

export const MERCHANT_FEE_UNSET_CODE = 'ledger.merchant_fee_unset';

export class MerchantFeeUnsetError extends LedgerError {
  constructor(readonly merchantId: string) {
    super(
      `Our fee on a payment to business ${merchantId} cannot be earned while the fee is blank. The fee is the owner's number; ` +
        'it has no default, so every fee is refused until it is set.',
      MERCHANT_FEE_UNSET_CODE,
    );
    this.name = 'MerchantFeeUnsetError';
  }
}

export interface MerchantFeeRate {
  readonly bps?: number | null;
}

function requireModule(module: unknown): string {
  if (typeof module !== 'string' || !MODULE_ID.test(module)) throw new InvalidEntryError('module must be a lower-case module id');
  return module;
}

function requireMerchant(merchantId: unknown): string {
  if (typeof merchantId !== 'string' || !isValidOwnerId('user', merchantId)) {
    throw new InvalidEntryError("merchantId must be the business's id as stored (a lowercase UUID)");
  }
  return merchantId;
}

function requireAsset(assetId: unknown): string {
  if (typeof assetId !== 'string' || !assetId.trim() || assetId.trim() !== assetId) {
    throw new InvalidEntryError('assetId is required, with no surrounding spaces');
  }
  return assetId;
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

export function merchantFeeReceivableAccount(module: string, merchantId: string, assetId: string): AccountRef {
  return chargeReceivable(requireModule(module), requireMerchant(merchantId), requireAsset(assetId));
}

export function earnedMerchantFeeKey(module: string, paymentId: string): string {
  return `merchant-fee:earned:${module}:${paymentId}`;
}

export interface MerchantFeeEarnInput {
  readonly module: string;
  readonly merchantId: string;
  readonly paymentId: string;
  readonly assetId: string;
  readonly grossAmount: Amount;
  readonly rate: MerchantFeeRate;
}

export function merchantFeeOf(merchantId: string, grossAmount: Amount, rate: MerchantFeeRate): Amount {
  const bps = rate?.bps ?? null;
  if (bps === null) throw new MerchantFeeUnsetError(merchantId);
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_BPS) throw new InvalidEntryError('the fee must be whole basis points from 0 to 10000');
  return mulBps(grossAmount, bps, 'floor');
}

export function merchantFeeEarn(input: MerchantFeeEarnInput): PostRequest {
  const module = requireModule(input.module);
  const merchantId = requireMerchant(input.merchantId);
  const assetId = requireAsset(input.assetId);
  if (typeof input.paymentId !== 'string' || !REF.test(input.paymentId)) {
    throw new InvalidEntryError('paymentId must be an id of at most 128 characters with no spaces or colons');
  }
  if (typeof input.grossAmount !== 'bigint' || input.grossAmount <= 0n) throw new InvalidEntryError('the payment must be above zero');
  const fee = merchantFeeOf(merchantId, input.grossAmount, input.rate);
  if (fee === 0n) throw new InvalidEntryError('our fee must be above zero; a payment with no fee posts nothing');

  const key = earnedMerchantFeeKey(module, input.paymentId);
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return {
    idempotencyKey: key,
    module,
    reason: 'merchant_fee.earned',
    meta: { merchantId, paymentId: input.paymentId, grossAmount: formatAmount(input.grossAmount), rateBps: input.rate.bps! },
    entries: [debit(houseFees(module, assetId), fee), credit(merchantFeeReceivableAccount(module, merchantId, assetId), fee)],
  };
}
