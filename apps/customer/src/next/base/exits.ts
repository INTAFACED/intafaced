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
 * What an order loses at its stop. One that adds to a trade speaks for itself first, because "risk $50" is about what is new: what the whole trade
 * makes at its stops is `whole`, and stands beside it under its own name.
 * `near`: a market order is counted with the worst price it may fill at, so `most` is the most. This is the same at the price that is shown, or
 * null where that says nothing new.
 */
export function stopOf(v: Preview | null | undefined): { most: Dec | null; near: Dec | null; whole: Dec | null } {
  const own = v?.effect === 'adds' ? (v.ownIfStop ?? null) : null,
    most = own ?? atStop(v),
    at = (v?.effect === 'opens' || own !== null) && most !== null ? (v?.filled?.ifStop ?? null) : null;
  return {
    most,
    near: at !== null && round(most!, 2, 'half-up') !== round(at, 2, 'half-up') ? at : null,
    whole: own === null ? null : atStop(v),
  };
}
/** What it makes at the target: the order alone where it adds to a trade and names one. */
export const targetOf = (v: Preview | null | undefined): Dec | null => (v?.effect === 'adds' ? v.ownIfTarget : null) ?? atTarget(v);
