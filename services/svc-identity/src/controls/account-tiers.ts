import type { AccountTier, AccountTierTerms } from '@intafaced/contracts';
import { ACCOUNT_TIER_TERM_KEYS, accountTierSchema } from '@intafaced/contracts/account-controls';

export function parseAccountTiers(raw: string | undefined): readonly AccountTier[] | undefined {
  if (raw === undefined || raw.trim() === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 50) return undefined;
  const tiers: AccountTier[] = [];
  for (const item of parsed) {
    const tier = accountTierSchema.safeParse(item);
    if (!tier.success || tiers.some((seen) => seen.id === tier.data.id)) return undefined;
    tiers.push(tier.data);
  }
  return tiers;
}

export function blankTierTerms(terms: AccountTierTerms): Array<(typeof ACCOUNT_TIER_TERM_KEYS)[number]> {
  return ACCOUNT_TIER_TERM_KEYS.filter((key) => terms[key] === null);
}
