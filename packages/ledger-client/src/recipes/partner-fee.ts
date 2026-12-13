import type { Amount } from '../money.js';
import { formatAmount, mulBps } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, LedgerError } from '../types.js';
import { houseFees, partnerFeeReceivable } from '../accounts.js';
import { ownFundsPlaceAccount, type OwnFundsPlace } from './own-funds.js';

const KEY_MAX = 200;
const MAX_BPS = 10_000;

const ID = /^[a-z0-9][a-z0-9_-]*$/;
const REF = /^[^\s:]{1,128}$/;

export const PARTNER_FEE_RATE_UNSET_CODE = 'ledger.partner_fee_rate_unset';

export class PartnerFeeRateUnsetError extends LedgerError {
  constructor(readonly partnerId: string) {
    super(
      `Our fee on a payment ${partnerId} processed cannot be earned while the fee rate is unset. The rate is the owner's number; ` +
        'it has no default, so every fee is refused until it is set.',
      PARTNER_FEE_RATE_UNSET_CODE,
    );
    this.name = 'PartnerFeeRateUnsetError';
  }
}

export interface PartnerFeeRate {
  readonly bps?: number | null;
}

export const PARTNER_FEE_RATE_UNSET: PartnerFeeRate = Object.freeze({ bps: null });

function requireId(name: string, value: unknown): string {
  if (typeof value !== 'string' || !ID.test(value)) throw new InvalidEntryError(`${name} must be a lower-case id with no ':' or '.'`);
  return value;
}

function requireRef(name: string, value: unknown): string {
  if (typeof value !== 'string' || !REF.test(value)) {
    throw new InvalidEntryError(`${name} must be an id of at most 128 characters with no spaces or colons`);
  }
  return value;
}

function requireAsset(assetId: unknown): string {
  if (typeof assetId !== 'string' || !assetId.trim() || assetId.trim() !== assetId) {
    throw new InvalidEntryError('assetId is required, with no surrounding spaces');
  }
  return assetId;
}

function requireKey(key: string): string {
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return key;
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

export function partnerFeeReceivableAccount(partnerId: string, assetId: string): AccountRef {
  return partnerFeeReceivable(requireId('partnerId', partnerId), requireAsset(assetId));
}

export function earnedPartnerFeeKey(partnerId: string, paymentId: string): string {
  return `partner-fee:earned:${partnerId}:${paymentId}`;
}

export interface PartnerFeeEarnInput {
  readonly partnerId: string;
  readonly module: string;
  readonly paymentId: string;
  readonly assetId: string;
  readonly grossAmount: Amount;
  readonly rate: PartnerFeeRate;
}

export function partnerFeeEarn(input: PartnerFeeEarnInput): PostRequest {
  const partnerId = requireId('partnerId', input.partnerId);
  const module = requireId('module', input.module);
  const paymentId = requireRef('paymentId', input.paymentId);
  const assetId = requireAsset(input.assetId);
  if (typeof input.grossAmount !== 'bigint' || input.grossAmount <= 0n) throw new InvalidEntryError('the payment must be above zero');

  const bps = input.rate?.bps ?? null;
  if (bps === null) throw new PartnerFeeRateUnsetError(partnerId);
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_BPS)
    throw new InvalidEntryError('the fee rate must be whole basis points from 0 to 10000');
  const fee = mulBps(input.grossAmount, bps, 'floor');
  if (fee === 0n) throw new InvalidEntryError('our fee must be above zero; a payment with no fee posts nothing');

  return {
    idempotencyKey: requireKey(earnedPartnerFeeKey(partnerId, paymentId)),
    module,
    reason: 'partner_fee.earned',
    meta: { partnerId, paymentId, grossAmount: formatAmount(input.grossAmount), rateBps: bps },
    entries: [debit(houseFees(module, assetId), fee), credit(partnerFeeReceivableAccount(partnerId, assetId), fee)],
  };
}

export interface PartnerFeeSettleInput {
  readonly partnerId: string;
  readonly module: string;
  readonly to: OwnFundsPlace;
  readonly settlementLineId: string;
  readonly assetId: string;
  readonly amount: Amount;
}

export function settledPartnerFeeKey(partnerId: string, assetId: string, settlementLineId: string): string {
  return `partner-fee:settled:${partnerId}:${assetId}:${settlementLineId}`;
}

export function partnerFeeSettle(input: PartnerFeeSettleInput): PostRequest {
  const partnerId = requireId('partnerId', input.partnerId);
  const module = requireId('module', input.module);
  const settlementLineId = requireRef('settlementLineId', input.settlementLineId);
  const assetId = requireAsset(input.assetId);
  if (typeof input.amount !== 'bigint' || input.amount <= 0n) throw new InvalidEntryError('a settlement must be above zero');
  const to = input.to;
  const allowed = to?.kind === 'treasury-wallet' || (to?.kind === 'partner-reserve' && to.partnerId === partnerId);
  if (!allowed)
    throw new InvalidEntryError('a partner settles our fees into our treasury wallet or our reserve at that partner, nowhere else');
  const place = ownFundsPlaceAccount(to, assetId);
  return {
    idempotencyKey: requireKey(settledPartnerFeeKey(partnerId, assetId, settlementLineId)),
    module,
    reason: 'partner_fee.settled',
    meta: { partnerId, to: place.ownerId, settlementLineId },
    entries: [debit(partnerFeeReceivableAccount(partnerId, assetId), input.amount), credit(place, input.amount)],
  };
}
