import { AuthError, TIER_ORDER, type Principal } from '@intafaced/auth';
import { checkAccess } from '@intafaced/config';
import { JurisdictionError } from '@intafaced/contracts/trpc';

export function assertPlaceEligible(input: { readonly tier: Principal['tier']; readonly region: string }): void {
  if (TIER_ORDER[input.tier] < TIER_ORDER.basic) {
    throw new AuthError('Verification tier "basic" is required', 'tier.insufficient');
  }
  const decision = checkAccess({ module: 'trade', plane: 'fiat', region: input.region, kycTier: input.tier });
  if (!decision.allowed) throw new JurisdictionError(decision);
}
