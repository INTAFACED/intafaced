export { askForTrades, onAsked } from '../../../base/own-line.ts';

/** The market their play money stood at, so that the way back from somebody's trades ends where they left it. */
let left: string | null = null;
export const placeLeft = (): string | null => left;
export const standsAt = (market: string): void => void (left = market);
/** Where the way back leads. The desk that asks for it may be gone by the time the play money stands there again, so the one that stands then goes there. */
let returns: string | null = null;
export const comesBackTo = (market: string | null): void => void (returns = market);
export function backAt(): string | null {
  const to = returns;
  returns = null;
  return to;
}
