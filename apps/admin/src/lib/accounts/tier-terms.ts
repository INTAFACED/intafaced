export const TIER_TERM_KEYS = ['ratePercent', 'monthlyFee', 'feeAssetId', 'dailyLimit', 'clearingDays'] as const;
export type TierTermKey = (typeof TIER_TERM_KEYS)[number];

export const TIER_TERM_LABEL: Readonly<Record<TierTermKey, string>> = {
  ratePercent: 'Rate (% a year)',
  monthlyFee: 'Monthly fee',
  feeAssetId: 'Fee and limit asset',
  dailyLimit: 'Daily limit',
  clearingDays: 'Clearing (days)',
};
