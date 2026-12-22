import { leverageBpsOf, leverageTimes, type VenueMarginMode, type VenueMarket } from '../../venue-api';

export interface LeverageDraft {
  readonly times: string | null;
  readonly mode: VenueMarginMode | null;
}

export interface UnsignedLeverage {
  readonly leverageBps: number;
  readonly marginMode: VenueMarginMode;
}

type SetLeverage = { readonly leverageBps: number; readonly marginMode: VenueMarginMode };

export function leverageDraftOf(market: VenueMarket, set: SetLeverage | null, read: boolean, draft: LeverageDraft) {
  const mode = draft.mode ?? (set && market.marginModes.includes(set.marginMode) ? set.marginMode : (market.marginModes[0] ?? 'isolated'));
  const times = draft.times ?? (set ? String(leverageTimes(set.leverageBps)) : '10');
  const typed = Number(times);
  const typedBps = Number.isInteger(typed) && typed >= 1 ? leverageBpsOf(typed) : null;
  const cap = market.maxLeverageBps;
  const withinCap = typedBps !== null && (cap === null || typedBps <= cap);
  const unsigned = set !== null && typedBps !== null && (typedBps !== set.leverageBps || mode !== set.marginMode);
  const touched = draft.times !== null || draft.mode !== null;
  const unsignedSetting: UnsignedLeverage | null =
    touched && withinCap && typedBps !== null && read && (set === null || unsigned) ? { leverageBps: typedBps, marginMode: mode } : null;
  return { mode, times, typedBps, cap, withinCap, unsigned, unsignedSetting };
}
