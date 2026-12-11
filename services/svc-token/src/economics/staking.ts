import { createHash } from 'node:crypto';
import { type Amount, ZERO, formatAmount, mulBps, parseAmount } from '@intafaced/ledger-client';

export type StakeTier = 'flex' | 'm3' | 'm12';

export interface StakeTierSpec {
  readonly lockDays: number;
  readonly multiplierBps: number;
  readonly label: string;
}

export const STAKE_TIERS: Readonly<Record<StakeTier, StakeTierSpec>> = {
  flex: { lockDays: 0, multiplierBps: 10_000, label: 'Flexible' },
  m3: { lockDays: 90, multiplierBps: 15_000, label: '3-Month Lock' },
  m12: { lockDays: 365, multiplierBps: 25_000, label: '12-Month Lock' },
};

const MS_PER_DAY = 86_400_000;

function specFor(tier: StakeTier): StakeTierSpec {
  const spec = STAKE_TIERS[tier];
  if (!spec) throw new RangeError(`Unknown stake tier "${tier}"`);
  return spec;
}

function assertValidDate(date: Date, label: string): void {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new RangeError(`${label} must be a valid Date`);
}

export function unlockDate(tier: StakeTier, startedAt: Date): Date | null {
  const spec = specFor(tier);
  assertValidDate(startedAt, 'startedAt');
  if (spec.lockDays === 0) return null;
  return new Date(startedAt.getTime() + spec.lockDays * MS_PER_DAY);
}

export function isUnlocked(tier: StakeTier, startedAt: Date, now: Date): boolean {
  const unlocksAt = unlockDate(tier, startedAt);
  assertValidDate(now, 'now');
  if (unlocksAt === null) return true;
  return now.getTime() >= unlocksAt.getTime();
}

export function stakeWeight(amount: Amount, tier: StakeTier): Amount {
  const spec = specFor(tier);
  if (amount < ZERO) throw new RangeError('Stake amount must not be negative');
  return mulBps(amount, spec.multiplierBps, 'floor');
}

export interface AccessTier {
  readonly name: string;
  readonly minStake: Amount;
  readonly launchpadAllocationTier: number;
  readonly otcAccess: boolean;
  readonly premiumLobbies: boolean;
  readonly vendorSlots: number;
}

export const ACCESS_TIERS: readonly AccessTier[] = [
  { name: 'Base', minStake: parseAmount('0'), launchpadAllocationTier: 0, otcAccess: false, premiumLobbies: false, vendorSlots: 0 },
  { name: 'Initiate', minStake: parseAmount('1000'), launchpadAllocationTier: 1, otcAccess: false, premiumLobbies: false, vendorSlots: 1 },
  { name: 'Operator', minStake: parseAmount('10000'), launchpadAllocationTier: 2, otcAccess: true, premiumLobbies: true, vendorSlots: 3 },
  {
    name: 'Architect',
    minStake: parseAmount('100000'),
    launchpadAllocationTier: 3,
    otcAccess: true,
    premiumLobbies: true,
    vendorSlots: 10,
  },
  {
    name: 'Sovereign',
    minStake: parseAmount('1000000'),
    launchpadAllocationTier: 4,
    otcAccess: true,
    premiumLobbies: true,
    vendorSlots: 50,
  },
];

export function accessTierFor(stakedAmount: Amount): AccessTier {
  if (stakedAmount < ZERO) throw new RangeError('Staked amount must not be negative');

  for (let i = ACCESS_TIERS.length - 1; i >= 0; i--) {
    const tier = ACCESS_TIERS[i];
    if (tier && stakedAmount >= tier.minStake) return tier;
  }
  throw new RangeError('ACCESS_TIERS has no zero-threshold base tier');
}

export interface FeeDiscountStep {
  readonly minStake: Amount;
  readonly discountBps: number;
}

export type FeeDiscountBasis = 'staked' | 'balance';

export interface FeeDiscountSchedule {
  readonly basis: FeeDiscountBasis;
  readonly tiers: readonly FeeDiscountStep[];
}

export const DEFAULT_FEE_DISCOUNT_SCHEDULE: FeeDiscountSchedule = {
  basis: 'staked',
  tiers: [
    { minStake: parseAmount('0'), discountBps: 0 },
    { minStake: parseAmount('1000'), discountBps: 1_000 },
    { minStake: parseAmount('10000'), discountBps: 2_000 },
    { minStake: parseAmount('100000'), discountBps: 3_500 },
    { minStake: parseAmount('1000000'), discountBps: 5_000 },
  ],
};

export const MAX_FEE_DISCOUNT_BPS = 5_000;

export function parseFeeDiscountSchedule(raw: unknown): FeeDiscountSchedule {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new RangeError('fee_discount_schedule must be a JSON object of { basis, tiers }');
  }

  const { basis, tiers } = raw as { basis?: unknown; tiers?: unknown };

  if (basis !== 'staked') {
    throw new RangeError(`fee_discount_schedule basis "${String(basis)}" is not implemented — only "staked" is (§4.3 divergence)`);
  }
  if (!Array.isArray(tiers) || tiers.length === 0) throw new RangeError('fee_discount_schedule.tiers must be a non-empty array');

  const parsed: FeeDiscountStep[] = tiers.map((tier, i) => {
    if (typeof tier !== 'object' || tier === null) throw new RangeError(`fee_discount_schedule.tiers[${i}] must be an object`);
    const { minStake, discountBps } = tier as { minStake?: unknown; discountBps?: unknown };

    if (typeof minStake !== 'string') {
      throw new RangeError(`fee_discount_schedule.tiers[${i}].minStake must be a decimal string, not a JSON number`);
    }
    const threshold = parseAmount(minStake);
    if (threshold < ZERO) throw new RangeError(`fee_discount_schedule.tiers[${i}].minStake must not be negative`);

    if (typeof discountBps !== 'number' || !Number.isInteger(discountBps) || discountBps < 0) {
      throw new RangeError(`fee_discount_schedule.tiers[${i}].discountBps must be a non-negative integer`);
    }
    if (discountBps > MAX_FEE_DISCOUNT_BPS) {
      throw new RangeError(
        `fee_discount_schedule.tiers[${i}].discountBps ${discountBps} exceeds the policy ceiling ${MAX_FEE_DISCOUNT_BPS}`,
      );
    }

    return { minStake: threshold, discountBps };
  });

  if (!parsed.some((step) => step.minStake === ZERO)) {
    throw new RangeError('fee_discount_schedule must contain a step with minStake "0"');
  }

  return { basis, tiers: parsed };
}

export function feeDiscountBps(stakedAmount: Amount, schedule: FeeDiscountSchedule): number {
  if (stakedAmount < ZERO) throw new RangeError('Staked amount must not be negative');

  let discount = 0;
  for (const step of schedule.tiers) {
    if (stakedAmount >= step.minStake && step.discountBps > discount) discount = step.discountBps;
  }
  return Math.min(discount, MAX_FEE_DISCOUNT_BPS);
}

export interface PublishedFeeDiscountSchedule {
  basis: 'staked';
  tiers: Array<{ minStake: string; discountBps: number }>;
}

export function publishableFeeDiscountSchedule(raw: unknown): PublishedFeeDiscountSchedule {
  const parsed = parseFeeDiscountSchedule(raw);
  parsed.tiers.forEach((step, i) => {
    const prev = parsed.tiers[i - 1];
    if (i === 0 && step.minStake !== ZERO) throw new RangeError('fee_discount_schedule.tiers[0].minStake must be "0"');
    if (prev && step.minStake <= prev.minStake) {
      throw new RangeError(`fee_discount_schedule.tiers[${i}].minStake must be above the step before it`);
    }
    if (prev && step.discountBps < prev.discountBps) {
      throw new RangeError(`fee_discount_schedule.tiers[${i}].discountBps must not be below the step before it`);
    }
  });
  return { basis: 'staked', tiers: parsed.tiers.map((step) => ({ minStake: formatAmount(step.minStake), discountBps: step.discountBps })) };
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function feeDiscountScheduleBlank(raw: unknown): boolean {
  if (raw == null) return true;
  if (typeof raw === 'string') return raw.trim() === '';
  if (typeof raw === 'object' && !Array.isArray(raw)) return Object.keys(raw).length === 0;
  return false;
}

export function feeDiscountScheduleVersion(raw: unknown): string {
  if (feeDiscountScheduleBlank(raw)) return 'unset';
  return `sha256:${createHash('sha256').update(stableJson(raw)).digest('hex')}`;
}

export function feeDiscountSchedulePayload(schedule: unknown): string {
  return stableJson(schedule);
}
