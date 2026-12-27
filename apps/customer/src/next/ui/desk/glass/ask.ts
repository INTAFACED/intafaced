export { askForTrades, onAsked } from '../../../base/own-line.ts';

/** The market their play money stood at, so that the way back from somebody's trades ends where they left it. */
let left: string | null = null;
export const placeLeft = (): string | null => left;
export const standsAt = (market: string): void => void (left = market);
