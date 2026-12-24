/**
 * What a stop or a target still makes, in one answer for every screen. Once a part was closed a person asks about what is left:
 * what was taken and what was already paid is theirs or gone, whatever the stop does. Until then it is the whole trade.
 */
import type { Dec, Exit, Preview } from '../plug.ts';
import { round } from './dec.ts';

export const atExit = (e: Exit | null | undefined): Dec | null => e?.rest ?? e?.result ?? null;
export const atStop = (v: Preview | null | undefined): Dec | null => v?.restIfStop ?? v?.ifStop ?? null;
export const atTarget = (v: Preview | null | undefined): Dec | null => v?.restIfTarget ?? v?.ifTarget ?? null;
/**
 * Where nobody can read how the trade began, such as one that was copied: what it still gains or loses from the price of now to there. Null where
 * `atStop` or `atTarget` says it, or nobody knows. A screen always says "from now" beside it.
 */
export const aheadAt = (v: Preview | null | undefined, what: 'stop' | 'target'): Dec | null =>
  (what === 'stop' ? atStop(v) : atTarget(v)) !== null ? null : ((what === 'stop' ? v?.aheadIfStop : v?.aheadIfTarget) ?? null);

/**
 * What an order loses at its stop. One that adds to a trade speaks for itself first, because "risk $50" is about what is new: what the whole trade
 * makes at its stops is `whole`, and stands beside it under its own name.
 * `at`: the price all of this is said for, the order's own where it speaks for the order. Never put another price beside these figures.
 * `near`: a market order is counted with the worst price it may get in at. This is the same at the price that is shown, or null where that says
 * nothing new. `reach`: how far past its price the stop may still fill, and what that makes. Nothing here is the most that can be lost.
 */
export function stopOf(v: Preview | null | undefined): {
  at: Dec | null;
  makes: Dec | null;
  near: Dec | null;
  reach: { price: Dec; makes: Dec } | null;
  whole: Dec | null;
} {
  const own = v?.effect === 'adds' ? (v.ownIfStop ?? null) : null,
    makes = own ?? atStop(v),
    at = (v?.effect === 'opens' || own !== null) && makes !== null ? (v?.filled?.ifStop ?? null) : null;
  return {
    at: (own === null ? v?.exits?.stop : v?.ownAt?.stop) ?? null,
    makes,
    near: at !== null && round(makes!, 2, 'half-up') !== round(at, 2, 'half-up') ? at : null,
    reach: v?.stopReach ?? null,
    whole: own === null ? null : atStop(v),
  };
}
/**
 * What it makes at the target, and at which: the order alone where it adds to a trade and names one. `held`: the trade has a target that covers only the
 * part held before, so this order has nothing to say about it. A review then leaves it out; "none" would be wrong.
 */
export function targetOf(v: Preview | null | undefined): { at: Dec | null; makes: Dec | null; held: boolean } {
  const adds = v?.effect === 'adds',
    own = adds ? (v.ownIfTarget ?? null) : null,
    makes = own ?? atTarget(v),
    at = (own !== null || (adds && makes === null) ? v?.ownAt?.target : v?.exits?.target) ?? null;
  return { at, makes, held: at === null && !!v?.exits?.target };
}

/** What stands beside each of these figures, the same on every screen. The prices come written the way that screen writes them. */
export const STOP_SAYS = {
  at: (stop: string): string => `Stop at ${stop}, about`,
  ahead: (what: 'stop' | 'target', price: string): string => `${what === 'stop' ? 'Stop' : 'Target'} at ${price}, from now about`,
  opened: (price: string): string => `The same, opened at ${price}`,
  reach: (price: string): string => `If the stop only fills at ${price}`,
} as const;
/** Where the exchange closes the trade by force, now and once this is through. Null: nobody can tell, and then nothing is said. */
export const endsAt = (v: Preview | null | undefined, say: (at: Dec) => string): string | null => {
  if (!v) return null;
  const { before, after } = v.liquidation;
  if (v.noLiquidationAfter) return 'No price reaches it';
  if (after === null) return null;
  return before === null || before === after ? say(after) : `${say(before)} → ${say(after)}`;
};
export const AHEAD_FOOT = 'What the trade still brings there, counted from the price of now, the fee of leaving paid.';
