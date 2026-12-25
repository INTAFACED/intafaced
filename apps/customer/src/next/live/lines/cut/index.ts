/**
 * BEST CUT: when a fall that happens in ordinary weeks would force-close the account,
 * finds the smallest cut that survives it at the lowest cost of leaving, in exact BigInt math.
 */
export {
  DEFAULT_MIN_WINDOWS,
  DEFAULT_ORDINARY_QUANTILE_BPS,
  DEFAULT_WINDOW_DAYS,
  historyFromMarketDays,
  ordinaryFall,
  type MarketHistory,
  type OpenLegSnapshot,
  type OrdinaryFallDirection,
  type OrdinaryFallOptions,
  type OrdinaryFallResult,
} from './ordinary-fall.ts';
export {
  closeShareForSize,
  findBestCut,
  type BestCutOptions,
  type BestCutResult,
  type PoolCutPlan,
  type PoolCutResult,
  type PoolUniformCut,
  type SingleTradeCut,
} from './solver.ts';
export { bestCutLine, formatCutShare, type CutWordsOptions, type FallLabel } from './words.ts';
export { assessLiveBestCut, evaluateBestCutHeadless, makeCutSpeaker, type LiveCutAssessment, type LiveCutInputs } from './adapter.ts';
