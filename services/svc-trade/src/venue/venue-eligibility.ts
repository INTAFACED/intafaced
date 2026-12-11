import { TIER_ORDER } from '@intafaced/auth';
import type { ListedVenueMarket } from './venue-listing.js';
import type { VenueGatedBlocker } from './venue-gated-list.js';

const VENUE_ELIGIBILITY_LEVELS = ['basic', 'full', 'institutional'] as const;
export type VenueEligibilityLevel = (typeof VENUE_ELIGIBILITY_LEVELS)[number];

export const VENUE_ELIGIBILITY_LEVEL_UNSET = 'trade.venue_eligibility_level_unset' as const;
const VENUE_ELIGIBILITY_LEVEL_INSUFFICIENT = 'trade.venue_eligibility_level_insufficient' as const;

export interface VenueEligibilityBlocker extends VenueGatedBlocker {
  readonly code: typeof VENUE_ELIGIBILITY_LEVEL_UNSET | typeof VENUE_ELIGIBILITY_LEVEL_INSUFFICIENT;
}

const isLevel = (v: string): v is VenueEligibilityLevel => VENUE_ELIGIBILITY_LEVELS.some((l) => l === v);
const TIER_RANK: ReadonlyMap<string, number> = new Map(Object.entries(TIER_ORDER));

export function parseVenueEligibilityLevel(raw: string | undefined): VenueEligibilityLevel | null {
  const v = (raw ?? '').trim();
  if (v === '') return null;
  if (!isLevel(v))
    throw new Error(
      `TRADE_USER_VENUE_ELIGIBILITY_LEVEL must be blank or one of ${VENUE_ELIGIBILITY_LEVELS.join(', ')}, got ${JSON.stringify(v)}`,
    );
  return v;
}

export function venueEligibilityBlocker(level: VenueEligibilityLevel | null, tier: string | null): VenueEligibilityBlocker | null {
  if (level === null)
    return {
      code: VENUE_ELIGIBILITY_LEVEL_UNSET,
      message: 'The eligibility level for perpetuals is not set, so no perpetual is open to any account',
    };
  const rank = (tier === null ? undefined : TIER_RANK.get(tier)) ?? -1;
  if (rank >= TIER_ORDER[level]) return null;
  return {
    code: VENUE_ELIGIBILITY_LEVEL_INSUFFICIENT,
    message: `Perpetuals here need the ${level} verification level; your account is below it`,
  };
}

export interface VenueEligibleInstrument {
  readonly symbol: string;
  readonly settleAsset: string;
  readonly maxLeverageBps: number | null;
}

export interface VenueEligibleInstruments {
  readonly level: VenueEligibilityLevel | null;
  readonly reason: VenueGatedBlocker | null;
  readonly instruments: readonly VenueEligibleInstrument[];
}

export function venueEligibleInstruments(
  markets: readonly ListedVenueMarket[],
  level: VenueEligibilityLevel | null,
  tier: string | null,
): VenueEligibleInstruments {
  const reason = venueEligibilityBlocker(level, tier);
  if (reason) return { level, reason, instruments: [] };
  const instruments = markets
    .filter((m) => m.kind === 'perpetual')
    .map((m) => ({
      symbol: m.symbol,
      settleAsset: m.marginAccount?.known ? m.marginAccount.value.collateralAsset : m.quoteAsset,
      maxLeverageBps: m.maxLeverageBps,
    }));
  return { level, reason: null, instruments };
}
