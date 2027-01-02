/** How far a price goes where nobody said how far, in percent. The sums that go with it are in `trade-risk.ts`. */
export const DEFAULT_MOVE = 5;
/** What was asked (`distanceAsked`) without its direction, for a list in which each trade is moved against itself. */
export const percentAsked = (move: number | null): number => Math.abs(move || DEFAULT_MOVE);
