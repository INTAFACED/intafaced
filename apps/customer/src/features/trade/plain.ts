/**
 * What this feature offers that draws nothing: the exchange's client, the one way an action is sent, and every rule about
 * sizes, prices and stops. `index.ts` also brings the old front's screens; a front with its own look imports this.
 */
export * from './venue-api';
export { createVenueActions, SESSION_NEEDED, type Acting, type ActionResult } from './venue/send-action';
export { noOrders, planMemory } from './venue/send-memory';
export { didNothing, findOutAll, FORMER_EXCHANGE, type Found } from './venue/find-out';
export { findOutWaits } from './venue/waits-out';
export type { WaitProof } from './venue/wait-proof';
export { holdBook, inMarket, type Asked, type Box, type Held, type HoldBook, type Proof, type Told } from './venue/unanswered';
export {
  chooseSigner,
  NOT_WHAT_WAS_ASKED,
  startClosing,
  startSession,
  whenConnected,
  type ClosingKey,
  type SessionSigning,
  type SignedOn,
} from './venue/session-signer';
export { newOrdersStopped, slippageLimit, valuedAt, valueOf } from './screen/desk/venue-desk';
export { closeMarketPrice } from './screen/futures/close-prices';
export {
  entryAnswer,
  entryKeyOf,
  EXIT_LEG_NAMES,
  MOST_TARGETS,
  readExitsNow,
  sentTogether,
  signsExitsWithEntry,
  type ExitLeg,
  type SentTogether,
} from './screen/futures/exits-with-entry';
export { runExitMove } from './screen/futures/exit-move-steps';
export { withOwnRates } from './screen/futures/own-rates';
export { centsUp, marginShortfall } from './screen/futures/margin-short';
export { sizeFromRisk } from './screen/futures/risk-strip';
export { underSmallestOrder } from './screen/futures/smallest-order';

export { stopPastLiquidation } from './screen/futures/stop-past-liquidation';
export { exitResultAt } from './screen/futures/ticket-exits';

export { nearestStep } from './screen/futures/ticket-size';
export { openingFeeBps, ticketSummary } from './screen/futures/ticket-summary';

export { sizeBelowMinimum, sizeFromValue, sizingPrice } from './screen/futures/value-size';
export { canonical, closingSide, exitWrongSide, limitRests, protectionClientId } from './screen/futures/venue-protect-logic';
export { clampToBand, planSplitOrders, takenAssets } from './screen/futures/venue-risk-logic';
export { priceStepOf } from './screen/perps/price-step';
export { behindSince, decidesAt, isWait, waitState, type WaitRow } from './screen/perps/wait-rows';
