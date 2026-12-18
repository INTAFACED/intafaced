import { POSTING_CHECK_IDS, POSTING_CHECK_STATES, POSTING_POLICIES } from '@intafaced/contracts/p2p-procedures';
import { KYC_TIERS, tierSatisfies, type KycTier } from '@intafaced/config';
import { SCALE, parseAmount } from '@intafaced/ledger-client';

export const POSTING_THRESHOLDS_SETTING = 'P2P_POSTING_THRESHOLDS';

export type PostingCheckId = (typeof POSTING_CHECK_IDS)[number];
export type PostingCheckState = (typeof POSTING_CHECK_STATES)[number];

export interface PostingCheck {
  readonly id: PostingCheckId;
  readonly state: PostingCheckState;
  readonly current: string | null;
  readonly required: string | null;
  readonly reason: string;
}

export interface FiatPostingThreshold {
  readonly minKycTier?: KycTier;
  readonly minCompletedOrders?: string;
  readonly minCompletionRatePct?: string;
  readonly maxOnlineAds?: string;
}

export type PostingThresholds =
  | { readonly status: 'absent' }
  | { readonly status: 'invalid' }
  | { readonly status: 'active'; readonly byFiat: ReadonlyMap<string, FiatPostingThreshold | 'none'> };

export type FiatPostingPolicy = (typeof POSTING_POLICIES)[number];

const FIAT = /^[A-Z]{3}$/;
const COUNT = /^\d{1,9}$/;
const PERCENT = /^\d{1,3}(?:\.\d{1,2})?$/;
const THRESHOLD_KEYS = new Set(['minKycTier', 'minCompletedOrders', 'minCompletionRatePct', 'maxOnlineAds']);

export function percentHundredths(value: string): number | null {
  if (!PERCENT.test(value)) return null;
  const hundredths = Number(parseAmount(value) / (SCALE / 100n));
  return hundredths <= 10_000 ? hundredths : null;
}

function parseThreshold(value: unknown): FiatPostingThreshold | 'none' | null {
  if (value === 'none') return 'none';
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.some(([key]) => !THRESHOLD_KEYS.has(key))) return null;
  const { minKycTier, minCompletedOrders, minCompletionRatePct, maxOnlineAds } = value as Record<string, unknown>;
  if (minKycTier !== undefined && !(typeof minKycTier === 'string' && (KYC_TIERS as readonly string[]).includes(minKycTier))) return null;
  if (minCompletedOrders !== undefined && !(typeof minCompletedOrders === 'string' && COUNT.test(minCompletedOrders))) return null;
  if (minCompletionRatePct !== undefined && !(typeof minCompletionRatePct === 'string' && percentHundredths(minCompletionRatePct) !== null))
    return null;
  if (maxOnlineAds !== undefined && !(typeof maxOnlineAds === 'string' && COUNT.test(maxOnlineAds))) return null;
  return {
    ...(minKycTier === undefined ? {} : { minKycTier: minKycTier as KycTier }),
    ...(minCompletedOrders === undefined ? {} : { minCompletedOrders }),
    ...(minCompletionRatePct === undefined ? {} : { minCompletionRatePct }),
    ...(maxOnlineAds === undefined ? {} : { maxOnlineAds }),
  };
}

export function parsePostingThresholds(raw: string | undefined): PostingThresholds {
  if (raw === undefined || raw.trim() === '') return { status: 'absent' };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { status: 'invalid' };
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { status: 'invalid' };
  const byFiat = new Map<string, FiatPostingThreshold | 'none'>();
  for (const [fiat, entry] of Object.entries(value)) {
    const threshold = FIAT.test(fiat) ? parseThreshold(entry) : null;
    if (threshold === null) return { status: 'invalid' };
    byFiat.set(fiat, threshold);
  }
  return byFiat.size === 0 ? { status: 'invalid' } : { status: 'active', byFiat };
}

export function fiatPostingPolicy(
  thresholds: PostingThresholds,
  fiatCurrency: string,
): { policy: FiatPostingPolicy; threshold: FiatPostingThreshold | null } {
  if (thresholds.status === 'invalid') return { policy: 'invalid', threshold: null };
  const entry = thresholds.status === 'active' ? thresholds.byFiat.get(fiatCurrency) : undefined;
  if (entry === undefined) return { policy: 'unset', threshold: null };
  return entry === 'none' ? { policy: 'none', threshold: null } : { policy: 'thresholds', threshold: entry };
}

export function needsOrderHistory(threshold: FiatPostingThreshold): boolean {
  return threshold.minCompletedOrders !== undefined || threshold.minCompletionRatePct !== undefined;
}

export interface PostingFacts {
  readonly tier: KycTier | undefined;
  readonly completedOrders: number;
  readonly countedOrders: number;
  readonly completionRatePct: string | null;
  readonly openAds: number;
}

function judge(id: PostingCheckId, met: boolean, current: string, required: string): PostingCheck {
  return { id, state: met ? 'met' : 'not_met', current, required, reason: met ? 'posting.met' : 'p2p.posting_threshold_not_met' };
}

export function postingChecks(threshold: FiatPostingThreshold, facts: PostingFacts): PostingCheck[] {
  const checks: PostingCheck[] = [];
  if (threshold.minKycTier !== undefined) {
    const required = threshold.minKycTier;
    checks.push(
      facts.tier === undefined
        ? { id: 'kyc_tier', state: 'unknown', current: null, required, reason: 'p2p.verification_level_unwired' }
        : judge('kyc_tier', tierSatisfies(facts.tier, required), facts.tier, required),
    );
  }
  if (threshold.minCompletedOrders !== undefined) {
    const required = threshold.minCompletedOrders;
    checks.push(judge('completed_orders', facts.completedOrders >= Number(required), String(facts.completedOrders), required));
  }
  if (threshold.minCompletionRatePct !== undefined) {
    const required = threshold.minCompletionRatePct;
    const target = BigInt(percentHundredths(required)!);
    const met = BigInt(facts.completedOrders) * 10_000n >= target * BigInt(facts.countedOrders);
    checks.push(
      target === 0n
        ? { id: 'completion_rate', state: 'met', current: facts.completionRatePct, required, reason: 'posting.met' }
        : facts.countedOrders === 0 || facts.completionRatePct === null
          ? { id: 'completion_rate', state: 'unknown', current: null, required, reason: 'p2p.completion_rate_none' }
          : judge('completion_rate', met, facts.completionRatePct, required),
    );
  }
  if (threshold.maxOnlineAds !== undefined) {
    const required = threshold.maxOnlineAds;
    checks.push(judge('online_ads', facts.openAds < Number(required), String(facts.openAds), required));
  }
  return checks;
}

export function asKycTier(value: string | undefined): KycTier | undefined {
  return KYC_TIERS.find((tier) => tier === value);
}
