import type { KycTier } from '@intafaced/config';
import { z } from 'zod';
import { asKycTier, percentHundredths, postingChecks, type PostingCheck, type PostingFacts } from './posting-eligibility.js';

export const AD_MAX_METHODS_SETTING = 'P2P_AD_MAX_METHODS';

const STORED = z.object({ minKycTier: z.unknown(), minCompletedOrders: z.unknown(), minCompletionRatePct: z.unknown() }).partial();

export type RequiredKycTier = Exclude<KycTier, 'none'>;

export type TakerRequirements = {
  readonly minKycTier?: RequiredKycTier;
  readonly minCompletedOrders?: string;
  readonly minCompletionRatePct?: string;
};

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

export function requirementsNeedHistory(requirements: TakerRequirements): boolean {
  return requirements.minCompletedOrders !== undefined || requirements.minCompletionRatePct !== undefined;
}

export function unmetRequirement(requirements: TakerRequirements, facts: Omit<PostingFacts, 'openAds'>): PostingCheck | null {
  return postingChecks(requirements, { ...facts, openAds: 0 }).find((check) => check.state !== 'met') ?? null;
}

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
