import type { Amount } from '../money.js';
import type { AccountRef, EntryInput, PostRequest } from '../types.js';
import { InvalidEntryError, isValidOwnerId } from '../types.js';
import { moduleAccount, rewardsEngine, userAvailable } from '../accounts.js';

const debit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'debit', amount });
const credit = (account: AccountRef, amount: Amount): EntryInput => ({ account, direction: 'credit', amount });

const REWARD_KEY_PATTERN = /^[a-z][a-z0-9-]*(:[A-Za-z0-9_-]+)+$/;

export const CAMPAIGN_REWARD_KEY_MAX = 200 - 'campaigns:forfeit:'.length;
const ASSET_MAX = 16;

function requireRewardKey(value: unknown): string {
  if (typeof value !== 'string' || value.length > CAMPAIGN_REWARD_KEY_MAX || !REWARD_KEY_PATTERN.test(value)) {
    throw new InvalidEntryError('rewardKey must be the stored campaign reward key (e.g. `task:<campaignId>:<accountId>:once`)');
  }
  return value;
}

function requireUserId(value: unknown): string {
  if (typeof value !== 'string' || !isValidOwnerId('user', value)) {
    throw new InvalidEntryError('userId must be the customer id as stored (a lowercase UUID, no padding)');
  }
  return value;
}

function requireAsset(value: unknown): string {
  if (typeof value !== 'string' || value === '' || value.length > ASSET_MAX || value.trim() !== value) {
    throw new InvalidEntryError('assetId must be the stored asset id (not blank, no padding, at most 16 characters)');
  }
  return value;
}

function requirePositive(name: string, value: Amount): void {
  if (typeof value !== 'bigint' || value <= 0n) throw new InvalidEntryError(`${name} must be positive`);
}

const lockPot = (rewardKey: string, assetId: string): AccountRef =>
  moduleAccount('campaigns', `lock:${rewardKey.replaceAll(':', '.')}`, assetId);

export function campaignLockAccount(rewardKey: string, assetId: string): AccountRef {
  return lockPot(requireRewardKey(rewardKey), requireAsset(assetId));
}

export interface CampaignLockInput {
  rewardKey: string;
  userId: string;
  assetId: string;
  amount: Amount;
}

function checked(input: CampaignLockInput, label: string) {
  const rewardKey = requireRewardKey(input.rewardKey);
  const userId = requireUserId(input.userId);
  const assetId = requireAsset(input.assetId);
  requirePositive(label, input.amount);
  return { rewardKey, userId, assetId, lock: lockPot(rewardKey, assetId) };
}

export function campaignRewardLock(input: CampaignLockInput): PostRequest {
  const p = checked(input, 'locked reward amount');
  return {
    idempotencyKey: `campaigns:lock:${p.rewardKey}`,
    module: 'campaigns',
    reason: 'campaigns.reward.locked',
    meta: { rewardKey: p.rewardKey, userId: p.userId },
    entries: [credit(rewardsEngine(p.assetId), input.amount), debit(p.lock, input.amount)],
  };
}

export function campaignRewardUnlock(input: CampaignLockInput): PostRequest {
  const p = checked(input, 'locked reward unlock amount');
  return {
    idempotencyKey: `campaigns:unlock:${p.rewardKey}`,
    module: 'campaigns',
    reason: 'campaigns.reward.unlocked',
    meta: { rewardKey: p.rewardKey, userId: p.userId },
    entries: [credit(p.lock, input.amount), debit(userAvailable(p.userId, p.assetId), input.amount)],
  };
}

export function campaignRewardForfeit(input: CampaignLockInput): PostRequest {
  const p = checked(input, 'locked reward forfeit amount');
  return {
    idempotencyKey: `campaigns:forfeit:${p.rewardKey}`,
    module: 'campaigns',
    reason: 'campaigns.reward.forfeited',
    meta: { rewardKey: p.rewardKey, userId: p.userId },
    entries: [credit(p.lock, input.amount), debit(rewardsEngine(p.assetId), input.amount)],
  };
}
