import type { VenueAccountSummary, VenueLeverage, VenueMarket } from '../venue-api';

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

/** 1× leverage in basis points of 1x: the setting a market with none of the person's own is switched to cross at. */
export const ONE_TIMES_BPS = 10_000;

/** One market the switch to cross sets, by one signed `update_leverage` (J-derivatives-25 #6). */
export interface CrossTarget {
  readonly symbol: string;
  readonly leverageBps: number;
}

/**
 * The markets a switch of the account to cross sets (J-derivatives-25 #6): each perpetual the venue offers in cross that
 * the account doesn't already hold in cross, at the person's own leverage on it as the venue reports it, or 1× where the
 * venue holds none for them (the lowest, our choice: the switch never raises anyone's leverage). A market the venue offers
 * only isolated is left as it is. Empty: the venue offers cross on no market, and the switch is refused.
 */
export function crossTargets(
  markets: readonly Pick<VenueMarket, 'symbol' | 'kind' | 'marginModes'>[],
  settings: ReadonlyMap<string, Pick<VenueLeverage, 'leverageBps' | 'marginMode'> | null>,
): CrossTarget[] {
  return markets
    .filter((m) => m.kind === 'perpetual' && m.marginModes.includes('cross'))
    .filter((m) => settings.get(m.symbol)?.marginMode !== 'cross')
    .map((m) => ({ symbol: m.symbol, leverageBps: settings.get(m.symbol)?.leverageBps ?? ONE_TIMES_BPS }));
}
