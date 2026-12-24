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
 * A new market order is counted with the worst price it may fill at, so what its stop loses is the most. This is the same at the price that is
 * shown, or null where that says nothing new: the two are then the same to the cent, or the order adds to a trade that was there.
 */
export function atStopNear(v: Preview | null | undefined): Dec | null {
  const [most, near] = [atStop(v), v?.filled?.ifStop ?? null];
  if (v?.effect !== 'opens' || most === null || near === null) return null;
  return round(most, 2, 'half-up') === round(near, 2, 'half-up') ? null : near;
}
