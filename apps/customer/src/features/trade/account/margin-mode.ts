import type { VenueAccountSummary } from '../venue-api';

/**
 * Why a switch of the venue account to cross can't start, or null when the precheck lists nothing blocking
 * (J-derivatives-25 #5 #6): `mode_unknown` when the venue reports no margin mode for the account, `already` when it
 * reports cross, `tiers_unpublished` when it publishes no cross maintenance tiers (absent or `known: false`). Every input
 * is the venue's own report; nothing here stands in for a figure it doesn't give.
 */
export function crossSwitchRefusal(
  summary: Pick<VenueAccountSummary, 'marginMode' | 'crossTiers'>,
): 'mode_unknown' | 'already' | 'tiers_unpublished' | null {
  if (summary.marginMode === undefined) return 'mode_unknown';
  if (summary.marginMode === 'cross') return 'already';
  if (!summary.crossTiers?.known) return 'tiers_unpublished';
  return null;
}
