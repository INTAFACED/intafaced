import { createHash } from 'node:crypto';
import type { Amount } from '../money.js';
import { formatAmount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, LedgerError, isValidOwnerId } from '../types.js';
import { moduleAccount, rewardsEngine } from '../accounts.js';
import { ownFundsPlaceAccount, type OwnFundsPlace } from './own-funds.js';

export const REWARD_ASSET = 'USDC';
const MODULE = 'campaigns';
const KEY_MAX = 200;

const CAMPAIGN_ID = /^[a-z0-9][a-z0-9_-]*$/;
const REWARD_ID = /^[a-z][a-z0-9-]*(:[A-Za-z0-9_-]+)+$/;
const REFERENCE = /^[A-Za-z0-9_-]+$/;
const WALLET_ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export const REWARD_CEILING_UNSET_CODE = 'ledger.reward_ceiling_unset';
export const REWARD_CEILING_EXCEEDED_CODE = 'ledger.reward_ceiling_exceeded';

export class RewardCeilingUnsetError extends LedgerError {
  constructor(readonly missing: readonly ('perCampaign' | 'total')[]) {
    super(
      `A reward cannot be owed while the reward ceiling is unset (${missing.join(', ')}). The ceiling is the owner's number; ` +
        'it has no default, so every reward is refused until it is set.',
      REWARD_CEILING_UNSET_CODE,
    );
    this.name = 'RewardCeilingUnsetError';
  }
}

export class RewardCeilingExceededError extends LedgerError {
  constructor(
    readonly which: 'perCampaign' | 'total',
    readonly ceiling: Amount,
    readonly wouldOwe: Amount,
  ) {
    super(
      `Owing this reward would take the ${which === 'perCampaign' ? "campaign's" : 'total'} rewards owed to ` +
        `${formatAmount(wouldOwe)}, past the ceiling of ${formatAmount(ceiling)}.`,
      REWARD_CEILING_EXCEEDED_CODE,
    );
    this.name = 'RewardCeilingExceededError';
  }
}

export interface RewardCeiling {
  readonly perCampaign?: Amount | null;
  readonly total?: Amount | null;
}

export const REWARD_CEILING_UNSET: RewardCeiling = Object.freeze({ perCampaign: null, total: null });

function requireCampaignId(value: unknown): string {
  if (typeof value !== 'string' || !CAMPAIGN_ID.test(value)) {
    throw new InvalidEntryError('campaignId must be the stored campaign id (lowercase, no `:` or `.`)');
  }
  return value;
}

function requireRewardId(value: unknown, campaignId: string): string {
  if (typeof value !== 'string' || !REWARD_ID.test(value)) {
    throw new InvalidEntryError('rewardId must be the decision record key (e.g. `campaign:<campaignId>:<accountId>:<task>`)');
  }
  if (value.split(':')[1] !== campaignId) throw new InvalidEntryError("rewardId must name the reward's own campaign");
  return value;
}

function requireReference(name: string, value: unknown): string {
  if (typeof value !== 'string' || value.length > 128 || !REFERENCE.test(value)) {
    throw new InvalidEntryError(`${name} must be the outside record's id (no spaces or colons, at most 128 characters)`);
  }
  return value;
}

function requireUsdc(value: unknown): string {
  if (value !== REWARD_ASSET) throw new InvalidEntryError(`rewards are owed and paid in ${REWARD_ASSET} only`);
  return value;
}

function requirePositive(name: string, value: Amount): void {
  if (typeof value !== 'bigint' || value <= 0n) throw new InvalidEntryError(`${name} must be above zero`);
}

function requireKey(key: string): string {
  if (key.length > KEY_MAX) throw new InvalidEntryError(`the post key would be longer than ${KEY_MAX} characters`);
  return key;
}

function rewardKey(prefix: string, rewardId: string): string {
  const whole = `${prefix}${rewardId}`;
  return whole.length <= KEY_MAX ? whole : `${prefix}h-${createHash('sha256').update(rewardId).digest('hex')}`;
}

function requireRunningTotal(name: string, value: unknown): Amount {
  if (typeof value !== 'bigint' || value < 0n) throw new InvalidEntryError(`${name} must be what is owed so far, zero or more`);
  return value;
}

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

export function campaignBudgetAccount(campaignId: string): AccountRef {
  return moduleAccount(MODULE, `budget:${requireCampaignId(campaignId)}`, REWARD_ASSET);
}

export function rewardOwedAccount(rewardId: string): AccountRef {
  if (typeof rewardId !== 'string' || !REWARD_ID.test(rewardId)) throw new InvalidEntryError('rewardId must be the decision record key');
  return moduleAccount(MODULE, `owed:${rewardId.replaceAll(':', '.')}`, REWARD_ASSET);
}

export interface CampaignBudgetFundInput {
  readonly campaignId: string;
  readonly decisionId: string;
  readonly assetId: string;
  readonly amount: Amount;
}

export function campaignBudgetFund(input: CampaignBudgetFundInput): PostRequest {
  const campaignId = requireCampaignId(input.campaignId);
  const decisionId = requireReference('decisionId', input.decisionId);
  const assetId = requireUsdc(input.assetId);
  requirePositive('campaign budget amount', input.amount);
  return {
    idempotencyKey: requireKey(`campaigns:budget-fund:${campaignId}:${decisionId}`),
    module: MODULE,
    reason: 'campaigns.budget.funded',
    meta: { campaignId, decisionId },
    entries: [credit(rewardsEngine(assetId), input.amount), debit(campaignBudgetAccount(campaignId), input.amount)],
  };
}

export interface RewardOweInput {
  readonly campaignId: string;
  readonly rewardId: string;
  readonly userId: string;
  readonly kind: 'reward' | 'cashback' | 'rebate' | 'referral' | 'prize';
  readonly assetId: string;
  readonly amount: Amount;
  readonly ceiling: RewardCeiling;
  readonly owedSoFar: { readonly campaign: Amount; readonly total: Amount };
}

const KINDS = new Set(['reward', 'cashback', 'rebate', 'referral', 'prize']);

export function rewardOwe(input: RewardOweInput): PostRequest {
  const campaignId = requireCampaignId(input.campaignId);
  const rewardId = requireRewardId(input.rewardId, campaignId);
  if (typeof input.userId !== 'string' || !isValidOwnerId('user', input.userId)) {
    throw new InvalidEntryError('userId must be the customer id as stored (a lowercase UUID)');
  }
  if (!KINDS.has(input.kind)) throw new InvalidEntryError('kind must be reward, cashback, rebate, referral or prize');
  const assetId = requireUsdc(input.assetId);
  requirePositive('reward owed amount', input.amount);

  const perCampaign = input.ceiling?.perCampaign ?? null;
  const total = input.ceiling?.total ?? null;
  const missing = [...(perCampaign === null ? ['perCampaign' as const] : []), ...(total === null ? ['total' as const] : [])];
  if (missing.length > 0) throw new RewardCeilingUnsetError(missing);
  if (typeof perCampaign !== 'bigint' || perCampaign < 0n || typeof total !== 'bigint' || total < 0n) {
    throw new InvalidEntryError('the reward ceiling must be an amount of zero or more');
  }
  const campaignSoFar = requireRunningTotal('owedSoFar.campaign', input.owedSoFar?.campaign);
  const totalSoFar = requireRunningTotal('owedSoFar.total', input.owedSoFar?.total);
  if (campaignSoFar > totalSoFar) throw new InvalidEntryError("one campaign cannot owe more than all campaigns' total");
  if (campaignSoFar + input.amount > perCampaign) {
    throw new RewardCeilingExceededError('perCampaign', perCampaign, campaignSoFar + input.amount);
  }
  if (totalSoFar + input.amount > total) throw new RewardCeilingExceededError('total', total, totalSoFar + input.amount);

  return {
    idempotencyKey: requireKey(`campaigns:owe:${rewardId}`),
    module: MODULE,
    reason: 'campaigns.reward.owed',
    meta: { campaignId, rewardId, userId: input.userId, kind: input.kind },
    entries: [credit(campaignBudgetAccount(campaignId), input.amount), debit(rewardOwedAccount(rewardId), input.amount)],
  };
}

export interface RewardPayOutInput {
  readonly rewardId: string;
  readonly from: OwnFundsPlace;
  readonly toWallet: string;
  readonly chainTx: string;
  readonly assetId: string;
  readonly amount: Amount;
}

export function rewardPayOut(input: RewardPayOutInput): PostRequest {
  const owed = rewardOwedAccount(input.rewardId);
  const chainTx = requireReference('chainTx', input.chainTx);
  if (typeof input.toWallet !== 'string' || !WALLET_ADDRESS.test(input.toWallet)) {
    throw new InvalidEntryError("toWallet must be the customer's own wallet address (0x and 40 hex characters)");
  }
  const assetId = requireUsdc(input.assetId);
  requirePositive('reward payment amount', input.amount);
  const place = ownFundsPlaceAccount(input.from, assetId);
  return {
    idempotencyKey: requireKey(`campaigns:reward-paid:${chainTx}`),
    module: MODULE,
    reason: 'campaigns.reward.paid_out',
    meta: { rewardId: input.rewardId, from: place.ownerId, toWallet: input.toWallet, chainTx },
    entries: [credit(owed, input.amount), debit(place, input.amount)],
  };
}

export interface RewardReclaimInput {
  readonly campaignId: string;
  readonly rewardId: string;
  readonly caseId: string;
  readonly assetId: string;
  readonly amount: Amount;
}

export function rewardReclaim(input: RewardReclaimInput): PostRequest {
  const campaignId = requireCampaignId(input.campaignId);
  const rewardId = requireRewardId(input.rewardId, campaignId);
  const caseId = requireReference('caseId', input.caseId);
  const assetId = requireUsdc(input.assetId);
  requirePositive('reward reclaim amount', input.amount);
  return {
    idempotencyKey: rewardKey('campaigns:reclaim:', rewardId),
    module: MODULE,
    reason: 'campaigns.reward.reclaimed',
    meta: { campaignId, rewardId, caseId },
    entries: [credit(rewardOwedAccount(rewardId), input.amount), debit(rewardsEngine(assetId), input.amount)],
  };
}
