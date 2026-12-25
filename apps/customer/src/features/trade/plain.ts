/**
 * What this feature offers that draws nothing: the exchange's client, the one way an action is sent, and every rule about
 * sizes, prices and stops. `index.ts` also brings the old front's screens; a front with its own look imports this.
 */
export * from './venue-api';
export { createVenueActions, keyOf, SESSION_KEY_GONE, SESSION_NEEDED, type Acting, type ActionResult } from './venue/send-action';
export { noOrders, planMemory } from './venue/send-memory';
export { didNothing, findOutAll, type Found } from './venue/find-out';
export { findOutWaits } from './venue/waits-out';
export type { WaitProof } from './venue/wait-proof';
export { holdBook, inMarket, type Asked, type Box, type Held, type HoldBook, type Proof, type Told } from './venue/unanswered';
export { chooseSigner, NOT_WHAT_WAS_ASKED, startSession, whenConnected, type SessionSigning, type SignedOn } from './venue/session-signer';
export { amountForValue, newOrdersStopped, slippageLimit, valuedAt, valueOf } from './screen/desk/venue-desk';
export { closeMarketPrice, closeWorstPrice } from './screen/futures/close-prices';
export {
  entryAnswer,
  entryKeyOf,
  readExitsNow,
  sentTogether,
  signsExitsWithEntry,
  type ExitLeg,
  type SentTogether,
} from './screen/futures/exits-with-entry';
export { runExitMove } from './screen/futures/exit-move-steps';
export { withOwnRates } from './screen/futures/own-rates';
export { centsDown, centsUp, marginShortfall } from './screen/futures/margin-short';
export { sizeFromRisk, type RiskFees, type RiskSize } from './screen/futures/risk-strip';
export { partTooSmall, smallestWords, underSmallestOrder } from './screen/futures/smallest-order';
export { beyondPrice, evenPrice } from './screen/futures/row-stop';
export type { EntryStopFacts } from './screen/futures/typed-trade';
export { stopPastLiquidation } from './screen/futures/stop-past-liquidation';
export { exitResultAt, type ExitBasis } from './screen/futures/ticket-exits';
export { inTheWay, isStopOf, stopLeft, stopsResting } from './screen/futures/stop-cover';
export { waitsToOpen } from './screen/futures/waiting-orders';
export { lateStop, liquidatedFirst } from './screen/futures/exit-figures';
export { nearestStep } from './screen/futures/ticket-size';
export { openingFeeBps, ticketSummary } from './screen/futures/ticket-summary';
export {
  figuresOf,
  stopAway,
  type TradeFacts,
  type TradeFigures,
  type TradeRefusal,
  type TypedAmount,
  type TypedTrade,
} from './screen/futures/typed-trade';
export { sizeBelowMinimum, sizeFromValue, sizingPrice, type ValueSize } from './screen/futures/value-size';
export { canonical, closingSide, exitWrongSide, limitRests, protectionClientId } from './screen/futures/venue-protect-logic';
export { clampToBand, planSplitOrders, takenAssets } from './screen/futures/venue-risk-logic';
export { priceStepOf } from './screen/perps/price-step';
export { behindSince, decidesAt, isWait, waitState, type WaitRow } from './screen/perps/wait-rows';
