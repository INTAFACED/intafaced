/** What only some presses need: a coin at a set price, a ladder, a change of an order that waits, several moved at once, and a turn. It comes with the first of them (`rarer-later.ts`). */
export { judgeCoin, planCoin, sameCoinTerms } from './coin';
export { planChange } from './change';
export { judgeLadder, planLadder } from './ladder';
export { planMoves } from './move-orders';
export { planFlip } from './turn';
export { planLeave } from './leave';
export { checkSpread, describeSpread } from './spread-terms';
