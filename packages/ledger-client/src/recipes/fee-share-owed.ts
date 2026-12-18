import type { Amount } from '../money.js';
import { formatAmount, mulBps } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, LedgerError, isValidOwnerId } from '../types.js';
import { houseFees, moduleAccount } from '../accounts.js';
import { BUILDER_FEE_POT, builderFeePayoutKey, earnedBuilderFeeKey, requireVenueFillId } from './builder-fee.js';
import { ownFundsPlaceAccount, type OwnFundsPlace } from './own-funds.js';

const MODULE = 'trade';
const KEY_MAX = 200;

const VENUE_ID = /^[a-z0-9][a-z0-9_-]*$/;
const VENUE_REF = /^[^\s:]+$/;
const CHAIN_TX = /^[A-Za-z0-9_-]+$/;
const WALLET_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const MAX_BPS = 10_000;

export const FEE_SHARE_RATE_UNSET_CODE = 'ledger.fee_share_rate_unset';
export const FEE_SHARE_EXCEEDED_CODE = 'ledger.fee_share_exceeded';
export const FEE_SHARE_OVER_CLAIM_CODE = 'ledger.fee_share_over_claim';

export class FeeShareRateUnsetError extends LedgerError {
  constructor() {
    super(
      "A fee share cannot be owed while its rate is unset. The rate is the owner's number; it has no default, so every fee " +
        'share is refused until it is set.',
      FEE_SHARE_RATE_UNSET_CODE,
    );
    this.name = 'FeeShareRateUnsetError';
  }
}

export class FeeShareExceededError extends LedgerError {
  constructor(
    readonly which: 'rate' | 'fee',
    readonly limit: Amount,
    readonly wouldOwe: Amount,
  ) {
    super(
      `This fee share would owe ${formatAmount(wouldOwe)}, past the ${which === 'rate' ? "rate's share of the fill's fee" : "fill's fee"} ` +
        `of ${formatAmount(limit)}.`,
      FEE_SHARE_EXCEEDED_CODE,
    );
    this.name = 'FeeShareExceededError';
  }
}

export class FeeShareOverClaimError extends LedgerError {
  constructor(
    readonly claimAmount: Amount,
    readonly amount: Amount,
  ) {
    super(
      `Setting aside ${formatAmount(amount)} for fee shares is more than the ${formatAmount(claimAmount)} this claim collected.`,
      FEE_SHARE_OVER_CLAIM_CODE,
    );
    this.name = 'FeeShareOverClaimError';
  }
}

export interface FeeShareRate {
  readonly bps?: number | null;
}

export const FEE_SHARE_RATE_UNSET: FeeShareRate = Object.freeze({ bps: null });

export interface FeeShareRecipient {
  readonly kind: 'lead-trader' | 'affiliate';
  readonly userId: string;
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

function requireRecipient(recipient: FeeShareRecipient): FeeShareRecipient {
  if (recipient?.kind !== 'lead-trader' && recipient?.kind !== 'affiliate') {
    throw new InvalidEntryError('recipient.kind must be lead-trader or affiliate');
  }
  if (typeof recipient.userId !== 'string' || !isValidOwnerId('user', recipient.userId)) {
    throw new InvalidEntryError("recipient.userId must be the person's id as stored (a lowercase UUID)");
  }
  return recipient;
}

function requireKey(key: string): string {
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return key;
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

export function feeShareBudgetAccount(venueId: string, assetId: string): AccountRef {
  return moduleAccount(MODULE, `fee-share-budget:${requireVenue(venueId)}`, requireAsset(assetId));
}

export function feeShareOwedAccount(recipient: FeeShareRecipient, assetId: string): AccountRef {
  const { kind, userId } = requireRecipient(recipient);
  return moduleAccount(MODULE, `fee-share-owed:${kind}.${userId}`, requireAsset(assetId));
}

export interface FeeShareBudgetFundInput {
  readonly venueId: string;
  readonly claimId: string;
  readonly assetId: string;
  readonly claimAmount: Amount;
  readonly amount: Amount;
}

export function feeShareBudgetFund(input: FeeShareBudgetFundInput): PostRequest {
  const venueId = requireVenue(input.venueId);
  const claimId = requireVenueRef('claimId', input.claimId);
  const assetId = requireAsset(input.assetId);
  const claimAmount = requirePositive('claimAmount', input.claimAmount);
  const amount = requirePositive('fee share budget amount', input.amount);
  if (amount > claimAmount) throw new FeeShareOverClaimError(claimAmount, amount);
  return {
    idempotencyKey: requireKey(`fee-share:budget-fund:${venueId}:${claimId}`),
    module: MODULE,
    reason: 'trade.fee_share.budget_funded',
    meta: { venueId, claimId, claimKey: builderFeePayoutKey(venueId, claimId), claimAmount: formatAmount(claimAmount) },
    entries: [credit(houseFees(BUILDER_FEE_POT, assetId), amount), debit(feeShareBudgetAccount(venueId, assetId), amount)],
  };
}

export interface FeeShareOweInput {
  readonly venueId: string;
  readonly venueAccount: string;
  readonly fillId: string;
  readonly recipient: FeeShareRecipient;
  readonly assetId: string;
  readonly feeEarned: Amount;
  readonly rate: FeeShareRate;
  readonly amount: Amount;
  readonly sharedSoFarOnFill: Amount;
}

export function feeShareOwe(input: FeeShareOweInput): PostRequest {
  const venueId = requireVenue(input.venueId);
  const venueAccount = requireVenueRef('venueAccount', input.venueAccount);
  const fillId = requireVenueFillId(input.fillId);
  const recipient = requireRecipient(input.recipient);
  const assetId = requireAsset(input.assetId);
  const feeEarned = requirePositive('feeEarned', input.feeEarned);
  const amount = requirePositive('fee share amount', input.amount);

  const bps = input.rate?.bps ?? null;
  if (bps === null) throw new FeeShareRateUnsetError();
  if (!Number.isInteger(bps) || bps < 0 || bps > MAX_BPS)
    throw new InvalidEntryError('the share rate must be whole basis points from 0 to 10000');
  const sharedSoFar = input.sharedSoFarOnFill;
  if (typeof sharedSoFar !== 'bigint' || sharedSoFar < 0n)
    throw new InvalidEntryError('sharedSoFarOnFill must be what is owed so far, zero or more');

  const atRate = mulBps(feeEarned, bps, 'floor');
  if (amount > atRate) throw new FeeShareExceededError('rate', atRate, amount);
  if (sharedSoFar + amount > feeEarned) throw new FeeShareExceededError('fee', feeEarned, sharedSoFar + amount);

  const earnKey = earnedBuilderFeeKey(venueId, venueAccount, fillId);
  return {
    idempotencyKey: requireKey(`fee-share:${earnKey}:${recipient.kind}:${recipient.userId}`),
    module: MODULE,
    reason: 'trade.fee_share.owed',
    meta: {
      venueId,
      earnKey,
      recipientKind: recipient.kind,
      userId: recipient.userId,
      rateBps: bps,
      feeEarned: formatAmount(feeEarned),
    },
    entries: [credit(feeShareBudgetAccount(venueId, assetId), amount), debit(feeShareOwedAccount(recipient, assetId), amount)],
  };
}

export interface FeeSharePayOutInput {
  readonly recipient: FeeShareRecipient;
  readonly from: OwnFundsPlace;
  readonly toWallet: string;
  readonly chainTx: string;
  readonly assetId: string;
  readonly amount: Amount;
}

export function feeSharePayOut(input: FeeSharePayOutInput): PostRequest {
  const recipient = requireRecipient(input.recipient);
  const assetId = requireAsset(input.assetId);
  if (typeof input.chainTx !== 'string' || input.chainTx.length > 128 || !CHAIN_TX.test(input.chainTx)) {
    throw new InvalidEntryError('chainTx must be the chain transaction hash (no spaces or colons, at most 128 characters)');
  }
  if (typeof input.toWallet !== 'string' || !WALLET_ADDRESS.test(input.toWallet)) {
    throw new InvalidEntryError("toWallet must be the recipient's own wallet address (0x and 40 hex characters)");
  }
  const amount = requirePositive('fee share payment amount', input.amount);
  const place = ownFundsPlaceAccount(input.from, assetId);
  return {
    idempotencyKey: requireKey(`fee-share:paid:${recipient.kind}:${recipient.userId}:${assetId}:${input.chainTx}`),
    module: MODULE,
    reason: 'trade.fee_share.paid_out',
    meta: {
      recipientKind: recipient.kind,
      userId: recipient.userId,
      from: place.ownerId,
      toWallet: input.toWallet,
      chainTx: input.chainTx,
    },
    entries: [credit(feeShareOwedAccount(recipient, assetId), amount), debit(place, amount)],
  };
}
