/**
 * ONE LINE: the contract and the one place that decides who speaks.
 *
 * Every moment (`start`, `before`, `open`, `day`, `loss`, `win`, `leave`) is a pure function `(facts: Facts) => Line | null`.
 * `pick(facts, speakers, silence)` runs them and returns at most one `Line`, strictly ordered:
 *   forced close near -> unprotected trade -> day's limit -> safe money -> win.
 * Ignored three times, a line goes quiet — except when a forced close is near.
 *
 * Pure data types live in `../../plug/lines.ts` and pure arbitration helpers in `../../base/one-line.ts` so `ui/` and
 * `base/command/` can share the exact same contract without importing `live/`.
 */
export type { Dec, Draft, Time } from '../../plug.ts';
export type { Facts, Line, LineFigure, LinePress, Lines, Moment, MoneyMove, Open, Silence, Speaker, Urgency } from '../../plug/lines.ts';
export {
  BEST_CUT_STORAGE_KEY,
  BEST_CUT_SWITCH,
  EMPTY_SILENCE,
  ONE_LINE_STORAGE_KEY,
  ONE_LINE_SWITCH,
  SILENCE_AFTER,
  TEST_MONEY_MARKER_SELECTOR,
  URGENCY_ORDER,
  bestCutOn,
  chooseLine,
  clearSilence,
  compareLines,
  deskSlotOf,
  isDraft,
  isMoneyMove,
  isOpen,
  isSilenced,
  isTestMoneyPage,
  isUrgentNotice,
  isValidLine,
  oneLineOn,
  recordDismiss,
  recordIgnore,
  urgencyOf,
  type SwitchEnv,
} from '../../base/one-line.ts';
export { day, suggestDayLimit } from './day.ts';
export { leave } from './leave.ts';
export {
  DEFAULT_FULL_CLOSE_SNAP_SHARE,
  assessLiveBestCut,
  barsFromMarketDays,
  barsFromMarketHistory,
  barsFromPastPrices,
  barsFromVenueCandles,
  bestCutLine,
  cleanMaxPartialStepOf,
  closeShareForSize,
  evaluateBestCutHeadless,
  findBestCut,
  historicalMove,
  historyFromDailyBars,
  historyFromMarketDays,
  makeCutSpeaker,
  ordinaryFall,
  poolLiquidationDrop,
  poolLiquidationDropForCuts,
  reviewCutForDraft,
  reviewCutSentence,
  worstDayTogether,
  worstWeekTogether,
  type BestCutOptions,
  type BestCutResult,
  type CutWordsOptions,
  type DailyPriceBar,
  type FallBasis,
  type FallLabel,
  type HistoricalMoveOptions,
  type HistoricalMoveSources,
  type LiveCutAssessment,
  type LiveCutInputs,
  type MarketHistory,
  type OrdinaryFallDirection,
  type OrdinaryFallOptions,
  type OrdinaryFallResult,
  type PastDailyPrices,
  type PoolCutPlan,
  type PoolDropBenefit,
  type PoolUniformCut,
  type SingleTradeCut,
  type VenueDailyCandle,
  type WorstDayOptions,
  type WorstWeekOptions,
} from './cut/index.ts';
export { createLines, type KeptValue, type LinesDeps } from './live.ts';
export { SPEAKERS, lineId, pick } from './speakers.ts';
export {
  EMPTY_NOTICE_MEMORY,
  OFF_SCREEN_SERVER_GAPS,
  deliverBrowserNotice,
  noticesAllowed,
  planUrgentNotice,
  type NoticeEligibility,
  type NoticeMemory,
  type NoticePlan,
  type UrgentNoticePayload,
} from './urgent-notice.ts';
