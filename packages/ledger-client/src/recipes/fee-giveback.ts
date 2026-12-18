import type { Amount } from '../money.js';
import { formatAmount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, LedgerError, isValidOwnerId } from '../types.js';
import { houseFees, moduleAccount } from '../accounts.js';
import { BUILDER_FEE_POT, earnedBuilderFeeKey, requireVenueFillId } from './builder-fee.js';
import { ownFundsPlaceAccount, type OwnFundsPlace } from './own-funds.js';

const MODULE = 'trade';
const KEY_MAX = 200;

const VENUE_ID = /^[a-z0-9][a-z0-9_-]*$/;
const VENUE_REF = /^[^\s:]+$/;
const STAFF_REF = /^[^\s:]+$/;
const CHAIN_TX = /^[A-Za-z0-9_-]+$/;
const WALLET_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export const FEE_GIVEBACK_APPROVERS_CODE = 'ledger.fee_giveback_approvers';
export const FEE_GIVEBACK_EXCEEDED_CODE = 'ledger.fee_giveback_exceeded';

export class FeeGiveBackApproversError extends LedgerError {
  constructor(readonly why: 'missing' | 'same') {
    super(
      why === 'same'
        ? 'A fee give-back needs two different approvers; the same approver cannot approve it twice.'
        : 'A fee give-back needs two approvers, each named by their staff id.',
      FEE_GIVEBACK_APPROVERS_CODE,
    );
    this.name = 'FeeGiveBackApproversError';
  }
}

export class FeeGiveBackExceededError extends LedgerError {
  constructor(
    readonly feePaid: Amount,
    readonly amount: Amount,
  ) {
    super(
      `Giving back ${formatAmount(amount)} is more than the ${formatAmount(feePaid)} fee the customer paid on that fill.`,
      FEE_GIVEBACK_EXCEEDED_CODE,
    );
    this.name = 'FeeGiveBackExceededError';
  }
}

function requireVenue(venueId: unknown): string {
  if (typeof venueId !== 'string' || !VENUE_ID.test(venueId)) throw new InvalidEntryError('venueId must be a lower-case venue id');
  return venueId;
}

function requireVenueRef(name: string, value: unknown): string {
  if (typeof value !== 'string' || !VENUE_REF.test(value))
    throw new InvalidEntryError(`${name} must be the venue's own id, with no spaces or colons`);
  return value;
}

function requireUser(userId: unknown): string {
  if (typeof userId !== 'string' || !isValidOwnerId('user', userId)) {
    throw new InvalidEntryError("userId must be the customer's id as stored (a lowercase UUID)");
  }
  return userId;
}

function requireAsset(assetId: unknown): string {
  if (typeof assetId !== 'string' || !assetId.trim() || assetId.trim() !== assetId) {
    throw new InvalidEntryError('assetId is required, with no surrounding spaces');
  }
  return assetId;
}

function requirePositive(name: string, value: unknown): Amount {
  if (typeof value !== 'bigint' || value <= 0n) throw new InvalidEntryError(`${name} must be above zero`);
  return value;
}

function requireApprovers(approvers: unknown): readonly [string, string] {
  if (!Array.isArray(approvers) || approvers.length !== 2) throw new FeeGiveBackApproversError('missing');
  const [a, b] = approvers as unknown[];
  if (typeof a !== 'string' || typeof b !== 'string' || !STAFF_REF.test(a) || !STAFF_REF.test(b)) {
    throw new FeeGiveBackApproversError('missing');
  }
  if (a.toLowerCase() === b.toLowerCase()) throw new FeeGiveBackApproversError('same');
  return [a, b];
}

function requireKey(key: string): string {
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return key;
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

export function feeGiveBackOwedAccount(userId: string, assetId: string): AccountRef {
  return moduleAccount(MODULE, `fee-giveback-owed:${requireUser(userId)}`, requireAsset(assetId));
}

export function feeGiveBackKey(venueId: string, venueAccount: string, fillId: string): string {
  return `fee-refund:${earnedBuilderFeeKey(venueId, venueAccount, fillId)}`;
}

export interface FeeGiveBackOweInput {
  readonly venueId: string;
  readonly venueAccount: string;
  readonly fillId: string;
  readonly userId: string;
  readonly assetId: string;
  readonly feePaid: Amount;
  readonly amount: Amount;
  readonly approvers: readonly [string, string];
}

export function feeGiveBackOwe(input: FeeGiveBackOweInput): PostRequest {
  const venueId = requireVenue(input.venueId);
  const venueAccount = requireVenueRef('venueAccount', input.venueAccount);
  const fillId = requireVenueFillId(input.fillId);
  const userId = requireUser(input.userId);
  const assetId = requireAsset(input.assetId);
  const feePaid = requirePositive('feePaid', input.feePaid);
  const amount = requirePositive('fee give-back amount', input.amount);
  const [approvedBy, secondApprover] = requireApprovers(input.approvers);
  if (amount > feePaid) throw new FeeGiveBackExceededError(feePaid, amount);

  const earnKey = earnedBuilderFeeKey(venueId, venueAccount, fillId);
  return {
    idempotencyKey: requireKey(feeGiveBackKey(venueId, venueAccount, fillId)),
    module: MODULE,
    reason: 'trade.fee_giveback.owed',
    meta: { venueId, earnKey, userId, feePaid: formatAmount(feePaid), approvedBy, secondApprover },
    entries: [credit(houseFees(BUILDER_FEE_POT, assetId), amount), debit(feeGiveBackOwedAccount(userId, assetId), amount)],
  };
}

export interface FeeGiveBackPayOutInput {
  readonly userId: string;
  readonly from: OwnFundsPlace;
  readonly toWallet: string;
  readonly chainTx: string;
  readonly assetId: string;
  readonly amount: Amount;
}

export function feeGiveBackPayOut(input: FeeGiveBackPayOutInput): PostRequest {
  const userId = requireUser(input.userId);
  const assetId = requireAsset(input.assetId);
  if (typeof input.chainTx !== 'string' || input.chainTx.length > 128 || !CHAIN_TX.test(input.chainTx)) {
    throw new InvalidEntryError('chainTx must be the chain transaction hash (no spaces or colons, at most 128 characters)');
  }
  if (typeof input.toWallet !== 'string' || !WALLET_ADDRESS.test(input.toWallet)) {
    throw new InvalidEntryError("toWallet must be the customer's own wallet address (0x and 40 hex characters)");
  }
  const amount = requirePositive('fee give-back payment amount', input.amount);
  const place = ownFundsPlaceAccount(input.from, assetId);
  return {
    idempotencyKey: requireKey(`fee-refund:paid:${userId}:${assetId}:${input.chainTx}`),
    module: MODULE,
    reason: 'trade.fee_giveback.paid_out',
    meta: { userId, from: place.ownerId, toWallet: input.toWallet, chainTx: input.chainTx },
    entries: [credit(feeGiveBackOwedAccount(userId, assetId), amount), debit(place, amount)],
  };
}
