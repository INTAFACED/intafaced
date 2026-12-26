/**
 * What the exchange wants kept of a trade in one market, by how large the trade is. A person reads it with their own listing. This is for an account
 * that is only looked at: anybody may ask for it, one market at a time.
 */
import { venueRiskLimitsSchema } from '@intafaced/contracts/trade-venue-door';
import type { HurtMarket } from '../../../features/trade/risk/hurt';
import { publicState } from '../market';
import { api, read } from '../services';
import { derive, perKey } from '../store';

/** It hardly ever changes. */
const STEPS_MS = 15 * 60_000;
const AGAIN_MS = 15_000;
const steps = perKey((symbol) =>
  read(
    `next-margin-steps:${symbol}`,
    (signal) => api.read().rest('/venue/risk-limits', venueRiskLimitsSchema, { query: { symbol }, signal }),
    STEPS_MS,
    undefined,
    AGAIN_MS,
  ),
);

/** Null: it isn't here yet, or the exchange doesn't say. Nothing is worked out with a step that nobody told us. */
export const marginRules = perKey((symbol) =>
  derive((get): HurtMarket | null => {
    const [state, { data }] = [get(publicState(symbol)), get(steps(symbol))];
    if (!state || !data?.tiers?.length || data.symbol !== symbol) return null;
    return {
      symbol,
      tickSize: state.tickSize,
      priceSignificantFigures: state.priceSignificantFigures ?? null,
      marginTiers: { known: true, value: data.tiers },
      listedBy: { known: false },
      session: state.session,
      mark: { known: false },
    };
  }),
);
