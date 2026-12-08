/**
 * WHAT AN AD ASKS OF THE PERSON WHO TAKES IT, AND HOW MANY METHODS IT MAY LIST (P-ads-merchant-04, J-p2p-03 #5).
 *
 * An advertiser may set counterparty requirements on an ad: a verification level, a number of finished orders and a
 * completion rate the taker must have. They are stored with the ad (`offers.taker_requirements`), written once at post
 * and copied on relist, and checked at take before anything is reserved: a taker below one is refused
 * `p2p.requirement_not_met` with the check, their own value (absent when they have none yet) and what they would need.
 * The checks are judged by `postingChecks`, the same code the posting checklist uses, so a level, an order count and a
 * rate mean the same thing on both sides.
 *
 * The owner caps how many payment methods one ad may list (`P2P_AD_MAX_METHODS`). Blank is unset: every post then
 * refuses `p2p.config_unset`, never "no cap". An ad listing more refuses `p2p.methods_over_cap` with the cap.
 */
import type { KycTier } from '@intafaced/config';
import { z } from 'zod';
import { asKycTier, percentHundredths, postingChecks, type PostingCheck, type PostingFacts } from './posting-eligibility.js';

export const AD_MAX_METHODS_SETTING = 'P2P_AD_MAX_METHODS';

/** The stored column's shape before each value is checked; anything else reads as no requirements. */
const STORED = z.object({ minKycTier: z.unknown(), minCompletedOrders: z.unknown(), minCompletionRatePct: z.unknown() }).partial();

/** A level a taker may be asked for: any but `none`, which asks nothing. */
export type RequiredKycTier = Exclude<KycTier, 'none'>;

export type TakerRequirements = {
  readonly minKycTier?: RequiredKycTier;
  readonly minCompletedOrders?: string;
  readonly minCompletionRatePct?: string;
};

/**
 * The requirements as stored, or null when the ad sets none. Only well-formed values are kept (a level from `KYC_TIERS`
 * other than `none`, a whole number of orders, a percent with at most two places up to 100); the contract refuses any
 * other at the door, so a value dropped here never came through it.
 */
export function takerRequirementsOf(value: unknown): TakerRequirements | null {
  const parsed = STORED.safeParse(value);
  if (!parsed.success) return null;
  const row = parsed.data;
  const tier = typeof row.minKycTier === 'string' ? asKycTier(row.minKycTier) : undefined;
  const out: TakerRequirements = {
    ...(tier === undefined || tier === 'none' ? {} : { minKycTier: tier }),
    ...(typeof row.minCompletedOrders === 'string' && /^\d{1,9}$/.test(row.minCompletedOrders)
      ? { minCompletedOrders: row.minCompletedOrders }
      : {}),
    ...(typeof row.minCompletionRatePct === 'string' && percentHundredths(row.minCompletionRatePct) !== null
      ? { minCompletionRatePct: row.minCompletionRatePct }
      : {}),
  };
  return Object.keys(out).length === 0 ? null : out;
}

/** Whether judging these requirements needs the taker's order history. */
export function requirementsNeedHistory(requirements: TakerRequirements): boolean {
  return requirements.minCompletedOrders !== undefined || requirements.minCompletionRatePct !== undefined;
}

/**
 * The first requirement the taker does not meet, in the order the ad shows them, or null. A check that cannot be read
 * (no level with the request, no finished order for a rate) is not met: the taker is refused with what they need.
 */
export function unmetRequirement(requirements: TakerRequirements, facts: Omit<PostingFacts, 'openAds'>): PostingCheck | null {
  return postingChecks(requirements, { ...facts, openAds: 0 }).find((check) => check.state !== 'met') ?? null;
}

/** The distinct methods an ad lists, by id: a method named twice counts once, as `methodAllowed` matches it. */
export function distinctMethodCount(methods: readonly unknown[]): number {
  const ids = methods.map((method) =>
    typeof method === 'string'
      ? method
      : method && typeof method === 'object' && 'id' in method
        ? String(method.id)
        : JSON.stringify(method),
  );
  return new Set(ids).size;
}
