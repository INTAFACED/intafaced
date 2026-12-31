/**
 * SAFE MONEY (`live/lines/safe/`):
 * "Whatever happens on the desk tonight, my rent is there."
 *
 * Unifies "How much money must stay safe?" with upcoming bills (`live/risk/bills.ts`), counts ONLY settled
 * usable cash outside trading (never exchange/trading/unified balances or volatile coins), calmly slows
 * transfers into trading that dip into safe money (never blocking, never touching closes or withdrawals),
 * and offers win sweeps ONLY when mathematically proven not to move any forced close nearer.
 */
export type { SafeMoneyPart, SafeMoneySetting, SafeMoneyStatus, SafeMoveCheck, SafeWinOffer } from '../../../plug/safe-money.ts';
export { SAFE_DIP_AFTER_LOSS_HOLD_MS, SAFE_DIP_HOLD_MS, SAFE_NORMAL_HOLD_MS } from '../../../plug/safe-money.ts';
export type {
  ExchangeAccountMode,
  MaxSafeWithdrawResult,
  SafeAccountFacts,
  SafeDraftMoveFact,
  SafeMarketFact,
  SafeOrderFact,
  SafeOutsideCashResult,
  SafePositionFact,
  SafeTargetResult,
  SafeWithdrawWayFact,
} from './types.ts';
export {
  CENT,
  SCALE,
  VENUE_USDC_STEP,
  computeMaxSafeWithdrawal,
  computeSafeOutsideCash,
  formatDec,
  formatUsd,
  parseExactDec,
  resolveSafeTarget,
  roundCentsCeil,
  roundCentsFloor,
  roundCentsHalfUp,
  verifyWithdrawalPreservesLiquidation,
} from './math.ts';
export {
  assessSafeStatus,
  assessSafeWin,
  checkSafeMove,
  factsToSafeFacts,
  safeLine,
  safeLossLine,
  safeLossSpeaker,
  safeSpeakers,
  safeStartLine,
  safeStartSpeaker,
  safeWinLine,
  safeWinSpeaker,
} from './engine.ts';
export { EMPTY_SAFE_SETTING, createSafeMoneyStore, normalizeSafeSetting, parseSafeAmount, type SafeMoneyStore } from './store.ts';
export {
  createSafeMoneyRemote,
  readLegacyBrowserSafeMoney,
  readSafeMoney,
  type SafeMoneyRecord,
  type SafeMoneyRemote,
  type SafeMoneyRemoteDeps,
} from './remote.ts';
export { buildSafeFacts, createSafeMoneyPart, type SafeMoneyLiveDeps } from './adapter.ts';
