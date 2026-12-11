import { z } from 'zod';

export const quantQuickStartOutputSchema = z.object({
  strategy: z.boolean(),
  backtest: z.boolean(),
  paperRun: z.boolean(),
});
export type QuantQuickStart = z.infer<typeof quantQuickStartOutputSchema>;

export const quantStrategySummarySchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  version: z.number().int().positive(),
  createdAt: z.string(),
});
export type QuantStrategySummary = z.infer<typeof quantStrategySummarySchema>;

export const quantStrategyListOutputSchema = z.object({
  strategies: z.array(quantStrategySummarySchema),
  nextCursor: z.string().nullable(),
});

const decimalText = z.string().regex(/^-?\d+(\.\d{1,18})?$/);

export const QUANT_BAR_SIZES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
export const QUANT_SIZING_KINDS = ['quantity', 'cash', 'percent_equity'] as const;

export const quantSignalRulesSchema = z.object({
  symbol: z.string().max(32),
  barSize: z.enum(QUANT_BAR_SIZES),
  signal: z.object({
    kind: z.literal('ma_cross'),
    average: z.enum(['sma', 'ema']),
    fast: z.string().max(12),
    slow: z.string().max(12),
  }),
  sizing: z.object({ kind: z.enum(QUANT_SIZING_KINDS), value: z.string().max(40) }),
  exit: z.object({ stopLossPercent: z.string().max(40), takeProfitPercent: z.string().max(40) }),
  pyramiding: z.string().max(12).optional(),
});
export type QuantSignalRules = z.infer<typeof quantSignalRulesSchema>;

export const quantRuleInputSchema = z.object({
  name: z.string(),
  type: z.enum(['symbol', 'integer', 'decimal']),
  required: z.boolean(),
  value: z.string(),
  min: z.string().nullable(),
  max: z.string().nullable(),
});

export const quantCompileOutputSchema = z.object({
  source: z.string(),
  inputs: z.array(quantRuleInputSchema),
});
export type QuantCompileOutput = z.infer<typeof quantCompileOutputSchema>;

export const quantStrategyRulesSchema = z.object({
  cash: decimalText,
  blocks: z.array(z.object({ side: z.enum(['buy', 'sell']), symbol: z.string(), qty: decimalText })),
  modules: quantSignalRulesSchema.nullable(),
  risk: z.object({ maxDrawdown: z.string(), maxNotional: z.string(), kill: z.string() }),
});

export const quantStrategyHeadSchema = quantStrategySummarySchema.merge(quantStrategyRulesSchema).extend({
  clientStrategyId: z.string(),
});
export type QuantStrategyHead = z.infer<typeof quantStrategyHeadSchema>;

export const QUANT_FOLDER_MAX = 40;
export const QUANT_DESCRIPTION_MAX = 500;
export const quantStrategyCardSchema = quantStrategySummarySchema.extend({
  folder: z.string(),
  description: z.string(),
  organised: z.number().int().nonnegative(),
  restores: z.number().int().nonnegative(),
  deletedAt: z.string().nullable(),
});
export type QuantStrategyCard = z.infer<typeof quantStrategyCardSchema>;
export const quantStrategyCardPageSchema = z.object({
  strategies: z.array(quantStrategyCardSchema),
  nextCursor: z.string().nullable(),
});

export const quantStrategyVersionSchema = z.object({
  version: z.number().int().positive(),
  name: z.string(),
  createdAt: z.string(),
  source: z.string(),
  blocks: z.array(z.object({ side: z.enum(['buy', 'sell']), symbol: z.string(), qty: z.string() })),
  releaseNote: z.string().default(''),
});
export type QuantStrategyVersion = z.infer<typeof quantStrategyVersionSchema>;

export const quantStrategyDetailSchema = quantStrategyCardSchema.extend({ versions: z.array(quantStrategyVersionSchema) });
export type QuantStrategyDetail = z.infer<typeof quantStrategyDetailSchema>;

export const QUANT_DIFF_OPS = ['same', 'removed', 'added'] as const;
const quantDiffLineSchema = z.object({ op: z.enum(QUANT_DIFF_OPS), text: z.string() });
export const quantVersionDiffSchema = z.object({
  from: z.number().int().positive(),
  to: z.number().int().positive(),
  source: z.array(quantDiffLineSchema),
  blocks: z.array(quantDiffLineSchema),
  rules: z.array(quantDiffLineSchema),
  changed: z.boolean(),
});
export type QuantVersionDiff = z.infer<typeof quantVersionDiffSchema>;

export const quantTemplateIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/);

export const quantTemplateVersionSchema = z.object({
  id: quantTemplateIdSchema,
  version: z.number().int().positive(),
  name: z.string(),
  description: z.string(),
  rules: quantSignalRulesSchema,
  releaseNote: z.string(),
  publishedAt: z.string(),
});
export type QuantTemplateVersion = z.infer<typeof quantTemplateVersionSchema>;

export const quantTemplateListOutputSchema = z.object({
  templates: z.array(quantTemplateVersionSchema),
  nextCursor: z.string().nullable(),
});

export const quantTemplateVersionSourceSchema = quantTemplateVersionSchema.extend({ source: z.string() });
export type QuantTemplateVersionSource = z.infer<typeof quantTemplateVersionSourceSchema>;

export const quantTemplateDetailSchema = z.object({
  id: quantTemplateIdSchema,
  versions: z.array(quantTemplateVersionSourceSchema).min(1),
});

export const quantTemplatePublishInputSchema = z.object({
  id: quantTemplateIdSchema,
  name: z.string().trim().min(1).max(128),
  description: z.string().trim().min(1).max(1000),
  rules: quantSignalRulesSchema,
  releaseNote: z.string().trim().min(1).max(1000),
  reason: z.string().trim().min(1).max(500),
  idempotencyKey: z.string().trim().min(1).max(128),
});
export type QuantTemplatePublishInput = z.infer<typeof quantTemplatePublishInputSchema>;

export const quantTemplateListingInputSchema = z.object({
  id: quantTemplateIdSchema,
  listed: z.boolean(),
  reason: z.string().trim().min(1).max(500),
  idempotencyKey: z.string().trim().min(1).max(128),
});
export type QuantTemplateListingInput = z.infer<typeof quantTemplateListingInputSchema>;
export const quantTemplateListingSchema = z.object({
  id: quantTemplateIdSchema,
  listed: z.boolean(),
  setAt: z.string(),
});

export const QUANT_FILL_TIMINGS = ['next_open'] as const;
export const QUANT_FEE_ROLES = ['taker', 'maker'] as const;
export const QUANT_BACKTEST_REJECT_REASONS = ['insufficient_cash', 'no_size', 'unfilled_at_window_end', 'reduce_only'] as const;
export const QUANT_BACKTEST_ASSUMPTIONS = [
  'long_only',
  'averages_over_traded_bars',
  'stop_loss_first',
  'take_profit_without_slippage',
  'open_position_marked_at_last_close',
  'risk_limits_not_simulated',
  'venue_close_before_exits',
  'margin_level_at_bar_low',
  'loss_beyond_margin',
  'equity_stop_at_bar_low',
] as const;

export const quantAccountRulesSchema = z.object({
  mode: z.literal('netting'),
  venueMarket: z.string().nullable(),
  maxLeverage: z.string().nullable(),
  maintenancePercent: z.string().nullable(),
  marginCallPercent: z.string().nullable(),
  test: z.boolean(),
});
export type QuantAccountRules = z.infer<typeof quantAccountRulesSchema>;
export const QUANT_EQUITY_STOP_POLICIES = ['reduce_only', 'close_out'] as const;
export type QuantEquityStopPolicy = (typeof QUANT_EQUITY_STOP_POLICIES)[number];
export const quantRiskEventSchema = z.object({
  ts: z.string(),
  kind: z.literal('equity_stop'),
  mode: z.enum(QUANT_EQUITY_STOP_POLICIES),
  floor: z.string(),
  equity: z.string(),
});
export type QuantRiskEvent = z.infer<typeof quantRiskEventSchema>;

export const QUANT_MARGIN_EVENTS = ['margin_call', 'venue_close'] as const;
export const quantMarginEventSchema = z.object({
  ts: z.string(),
  kind: z.enum(QUANT_MARGIN_EVENTS),
  price: z.string(),
  marginLevelPercent: z.string(),
});
export type QuantMarginEvent = z.infer<typeof quantMarginEventSchema>;

export const quantBacktestInputSchema = z.object({
  strategyId: z.string().min(1),
  strategyVersion: z.number().int().positive(),
  cash: z.string(),
  from: z.string(),
  to: z.string(),
  fillTiming: z.string(),
  costs: z.object({ feeRole: z.string(), slippageBps: z.string(), delayBars: z.string() }),
  split: z.object({ preset: z.string(), outOfSampleFrom: z.string().optional() }).optional(),
  enforceHoldout: z.boolean().optional(),
  simulatedAccount: z.object({ leverage: z.string() }).optional(),
  outOfSampleStatus: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  strategyVariantCount: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
});
export type QuantBacktestInput = z.infer<typeof quantBacktestInputSchema>;

export const QUANT_SPLIT_PRESETS = ['1/2', '1/3', '1/4', 'custom'] as const;
export type QuantSplitPreset = (typeof QUANT_SPLIT_PRESETS)[number];

export function quantOutOfSampleFrom(
  window: { readonly fromMs: number; readonly toMs: number },
  preset: QuantSplitPreset,
  spanMs: number,
  customMs?: number,
): number | null {
  const share = preset === '1/2' ? 2 : preset === '1/3' ? 3 : preset === '1/4' ? 4 : null;
  const raw = share === null ? customMs : window.toMs - Math.floor((window.toMs - window.fromMs) / share);
  if (raw === undefined || !Number.isFinite(raw)) return null;
  const at = Math.ceil(raw / spanMs) * spanMs;
  return at - window.fromMs >= spanMs && window.toMs - at >= spanMs ? at : null;
}

/** The owner's out-of-sample criteria a verdict is judged against (ENGINE MT-7). Each null one is not set. */
export const QUANT_VERDICT_CRITERIA = ['minTrades', 'minReturnPercent', 'maxDrawdownPercent', 'maxShortfallPercent', 'maxPValue'] as const;
export const quantVerdictCriteriaSchema = z.object({
  minTrades: z.string().nullable(),
  minReturnPercent: z.string().nullable(),
  maxDrawdownPercent: z.string().nullable(),
  maxShortfallPercent: z.string().nullable(),
  /**
   * The largest chance a result's edge is luck that still lets it pass (J-algo-dev-02 #8): every chance test's p-value
   * must be at or under it. Default null, so a run stored before it existed reads it as not set.
   */
  maxPValue: z.string().nullable().default(null),
});
export type QuantVerdictCriteria = z.infer<typeof quantVerdictCriteriaSchema>;
export const QUANT_VERDICT_STATUSES = ['passed', 'failed', 'inconclusive'] as const;

/**
 * The checks a result carries (ENGINE BT-9): what was measured, against the owner's threshold where one applies. A
 * blank threshold reads `not_set` and raises no warning; a check the run cannot make reads `not_applicable` with why.
 * Look-ahead and repainting cannot happen by how the engine is built, and say so.
 */
export const QUANT_CHECKS = [
  'sample_gap',
  'variant_count',
  'bar_offset',
  'bar_type',
  'look_ahead',
  'repainting',
  'deflated_sharpe',
  'random_control',
  'late_and_costly',
  'inside_bar_fills',
] as const;
/** The checks that test a result against chance (J-algo-dev-02 #8): failing any, it reads not distinguishable from chance. */
export const QUANT_CHANCE_CHECKS = ['deflated_sharpe', 'random_control', 'late_and_costly'] as const;
/** Random-signal controls each bar backtest runs beside itself, so the smallest p-value one can show is 1 in 40. */
export const QUANT_CONTROL_RUNS = 39;
export const QUANT_CHECK_STATUSES = ['warning', 'clear', 'not_set', 'not_applicable', 'by_construction'] as const;
export const quantCheckThresholdsSchema = z.object({
  maxSampleGapPercent: z.string().nullable(),
  maxVariants: z.string().nullable(),
  maxOffsetShiftPercent: z.string().nullable(),
});
export type QuantCheckThresholds = z.infer<typeof quantCheckThresholdsSchema>;
export const quantCheckSchema = z.object({
  name: z.enum(QUANT_CHECKS),
  status: z.enum(QUANT_CHECK_STATUSES),
  threshold: z.string().nullable(),
  evidence: z.record(z.string(), z.string().nullable()),
});
export type QuantCheck = z.infer<typeof quantCheckSchema>;

export const quantBacktestTradeSchema = z.object({
  ts: z.string(),
  side: z.enum(['buy', 'sell']),
  reason: z.enum(['signal', 'stop_loss', 'take_profit', 'venue_close', 'close_out']),
  qty: decimalText,
  barPrice: decimalText,
  price: decimalText,
  fee: decimalText,
  slippage: decimalText,
});
export type QuantBacktestTrade = z.infer<typeof quantBacktestTradeSchema>;

export const quantCoverageSchema = z.object({
  barSize: z.enum(QUANT_BAR_SIZES),
  bars: z.number().int().nonnegative(),
  expected: z.number().int().nonnegative(),
  first: z.string().nullable(),
  last: z.string().nullable(),
  gaps: z.array(z.object({ from: z.string(), to: z.string() })),
  fraction: decimalText,
});
export type QuantCoverage = z.infer<typeof quantCoverageSchema>;

export const quantBacktestFeeSchema = z.object({
  symbol: z.string(),
  version: z.string(),
  makerBps: z.number().int(),
  takerBps: z.number().int(),
});
export type QuantBacktestFee = z.infer<typeof quantBacktestFeeSchema>;

export const quantMetricSchema = z.object({ value: decimalText.nullable(), reason: z.string().nullable() });
export type QuantMetric = z.infer<typeof quantMetricSchema>;

export const quantRoundTripSchema = z.object({
  side: z.literal('long'),
  entryTs: z.string(),
  exitTs: z.string(),
  qty: decimalText,
  entryPrice: decimalText,
  exitPrice: decimalText,
  fees: decimalText,
  profit: decimalText,
  holdingMs: z.number().int().nonnegative(),
});
export type QuantRoundTrip = z.infer<typeof quantRoundTripSchema>;

export const quantBacktestMetricsSchema = z.object({
  returns: z.object({
    net: quantMetricSchema,
    netPercent: quantMetricSchema,
    grossProfit: quantMetricSchema,
    grossLoss: quantMetricSchema,
    profitFactor: quantMetricSchema,
    expectedPayoff: quantMetricSchema,
    sharpe: quantMetricSchema,
    sortino: quantMetricSchema,
  }),
  risk: z.object({
    maxDrawdown: quantMetricSchema,
    maxDrawdownPercent: quantMetricSchema,
    longestDrawdownBars: quantMetricSchema,
    maxRunUp: quantMetricSchema,
    maxRunUpPercent: quantMetricSchema,
  }),
  trades: z.object({
    roundTrips: z.number().int().nonnegative(),
    wins: z.number().int().nonnegative(),
    losses: z.number().int().nonnegative(),
    winRate: quantMetricSchema,
    averageWin: quantMetricSchema,
    averageLoss: quantMetricSchema,
    largestWin: quantMetricSchema,
    largestLoss: quantMetricSchema,
    longestWinStreak: z.number().int().nonnegative(),
    longestLossStreak: z.number().int().nonnegative(),
    averageHoldingMs: quantMetricSchema,
  }),
  roundTrips: z.array(quantRoundTripSchema),
});
export type QuantBacktestMetrics = z.infer<typeof quantBacktestMetricsSchema>;

export const QUANT_BACKTEST_LOG_LEVELS = ['info', 'warn'] as const;
export const quantBacktestLogLineSchema = z.object({
  level: z.enum(QUANT_BACKTEST_LOG_LEVELS),
  code: z.string(),
  ts: z.string().nullable(),
  values: z.record(z.string(), z.string()),
});
export type QuantBacktestLogLine = z.infer<typeof quantBacktestLogLineSchema>;

export const quantSampleSectionSchema = z.object({
  from: z.string(),
  to: z.string(),
  startEquity: decimalText,
  endEquity: decimalText,
  returnPercent: quantMetricSchema,
  maxDrawdownPercent: quantMetricSchema,
  roundTrips: z.number().int().nonnegative(),
});
export type QuantSampleSection = z.infer<typeof quantSampleSectionSchema>;

/** The random-signal controls of a run: how many, the seed, each control's return, and how many matched or beat the run. */
export const quantControlsSchema = z.object({
  runs: z.number().int().positive(),
  seed: z.string(),
  /** Each control's whole-window return in percent, in the order they ran; a null one had no defined return. */
  returnPercents: z.array(z.string().nullable()),
  medianReturnPercent: z.string().nullable(),
});
/** The run again one bar later than its own delay, at twice its fee rate and slippage. */
export const quantStressRunSchema = z.object({
  delayBars: z.number().int().nonnegative(),
  feeBps: z.number().int().nonnegative(),
  slippageBps: decimalText,
  returnPercent: quantMetricSchema,
  trades: z.number().int().nonnegative(),
});
/** Fills the run assumed inside a bar, and its return with each filled at the next bar's open instead. */
export const quantNextOpenRunSchema = z.object({
  insideBarFills: z.number().int().nonnegative(),
  returnPercent: quantMetricSchema,
  trades: z.number().int().nonnegative(),
});
/** The signal inputs one search variant ran with in place of the version's. */
export const quantSearchParamsSchema = z.object({ searchKey: z.string(), fast: z.string(), slow: z.string() });

export const quantBacktestResultSchema = z.object({
  runId: z.string(),
  runKey: z.string(),
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  symbol: z.string(),
  window: z.object({ from: z.string(), to: z.string() }),
  fillTiming: z.enum(QUANT_FILL_TIMINGS),
  costs: z.object({
    feeScheduleVersion: z.string(),
    feeRole: z.enum(QUANT_FEE_ROLES),
    feeBps: z.number().int(),
    slippageBps: decimalText,
    delayBars: z.number().int().nonnegative(),
  }),
  coverage: quantCoverageSchema,
  trades: z.array(quantBacktestTradeSchema),
  rejected: z.array(z.object({ ts: z.string(), side: z.enum(['buy', 'sell']), reason: z.enum(QUANT_BACKTEST_REJECT_REASONS) })),
  assumptions: z.array(z.enum(QUANT_BACKTEST_ASSUMPTIONS)),
  equity: z.array(z.object({ ts: z.string(), equity: decimalText, marginLevelPercent: decimalText.nullable().optional() })),
  totals: z.object({
    startCash: decimalText,
    gross: decimalText,
    fees: decimalText,
    slippage: decimalText,
    net: decimalText,
    endEquity: decimalText,
    openQty: decimalText,
  }),
  metrics: quantBacktestMetricsSchema,
  split: z.object({ preset: z.enum(QUANT_SPLIT_PRESETS), outOfSampleFrom: z.string() }).nullable(),
  sections: z.object({ inSample: quantSampleSectionSchema, outOfSample: quantSampleSectionSchema }).nullable(),
  verdict: z.object({
    status: z.enum(QUANT_VERDICT_STATUSES),
    reasons: z.array(z.string()),
    unset: z.array(z.enum(QUANT_VERDICT_CRITERIA)),
    criteria: quantVerdictCriteriaSchema,
  }),
  variantCount: z.number().int().positive().nullable(),
  holdout: z.object({ enforced: z.boolean(), from: z.string().nullable() }),
  ignoredInputs: z.array(z.string()),
  account: quantAccountRulesSchema.extend({ leverage: z.string() }).nullable(),
  marginEvents: z.array(quantMarginEventSchema),
  riskEvents: z.array(quantRiskEventSchema),
  offsetRun: z.object({ from: z.string(), returnPercent: quantMetricSchema, trades: z.number().int().nonnegative() }).nullable(),
  /**
   * Random-signal controls on the same bars and costs (J-algo-dev-02 #8): entries and exits at random closes, as often
   * as the strategy itself entered, from a seed derived from the run key. Null on a run stored before they existed.
   */
  controls: quantControlsSchema.nullable(),
  /** The same rules run again one bar late and at double fees and slippage (J-algo-dev-02 #8). Null as for `controls`. */
  stressRun: quantStressRunSchema.nullable(),
  /**
   * Exits the run filled inside a bar (a stop loss or take profit at its level), and the same run with every one of them
   * filled at the next bar's open instead (J-algo-dev-02 #9). Null as for `controls`.
   */
  nextOpenRun: quantNextOpenRunSchema.nullable(),
  /** The parameters a search tried on this run, over the version's own; null for a run of the version as saved. */
  search: quantSearchParamsSchema.nullable(),
  /** Overfitting, look-ahead and repainting checks, derived on every read; every check is listed, none is hidden. */
  checks: z.array(quantCheckSchema),
  log: z.array(quantBacktestLogLineSchema),
  simulated: z.literal(true),
  live: z.literal(false),
  claimLabel: z.literal('Historical simulation — not a forecast'),
});
export type QuantBacktestResult = z.infer<typeof quantBacktestResultSchema>;

/** The signal inputs a search tries (J-algo-dev-02 #8): whole bar counts, each list without repeats. */
const searchBars = z
  .array(z.string().regex(/^\d{1,4}$/))
  .min(1)
  .max(25);
export const quantSearchGridSchema = z.object({ fast: searchBars, slow: searchBars });
export const quantSearchResultSchema = z.object({
  searchKey: z.string(),
  /** Every variant the search tried, in the order it ran each. */
  variants: z.array(
    z.object({
      runId: z.string(),
      fast: z.string(),
      slow: z.string(),
      variantCount: z.number().int().positive().nullable(),
      returnPercent: quantMetricSchema,
      verdict: z.enum(QUANT_VERDICT_STATUSES),
    }),
  ),
});
export type QuantSearchResult = z.infer<typeof quantSearchResultSchema>;
/** Runs checked against chance together, each p-value with its Holm correction. */
export const quantChanceTogetherSchema = z.object({
  maxPValue: z.string(),
  rows: z.array(
    z.object({
      runId: z.string(),
      strategyId: z.string(),
      strategyVersion: z.number().int().positive(),
      pValue: z.string(),
      holmPValue: z.string(),
      distinguishable: z.boolean(),
    }),
  ),
});
export type QuantChanceTogether = z.infer<typeof quantChanceTogetherSchema>;

/** One stored bar backtest of the caller's, as the run history lists it: newest first, with its label. */
export const quantBacktestHistoryRowSchema = z.object({
  runId: z.string(),
  strategyId: z.string().nullable(),
  strategyVersion: z.number().int().positive().nullable(),
  started: z.string(),
  finished: z.string().nullable(),
  outcome: z.string().nullable(),
  label: z.string().nullable(),
});
export type QuantBacktestHistoryRow = z.infer<typeof quantBacktestHistoryRowSchema>;
export const quantBacktestHistorySchema = z.object({
  runs: z.array(quantBacktestHistoryRowSchema),
  nextCursor: z.string().nullable(),
});
export const QUANT_RUN_LABEL_MAX = 80;

export const QUANT_REPORT_SECTIONS = ['parameters', 'statistics', 'charts', 'coverage', 'warnings', 'labels'] as const;
export const quantReportRowSchema = z.object({
  name: z.string().min(1),
  value: z.string().min(1),
});
export const quantReportSectionSchema = z.object({
  id: z.enum(QUANT_REPORT_SECTIONS),
  rows: z.array(quantReportRowSchema).min(1),
});
export const quantReportSchema = z.object({
  runId: z.string(),
  claimLabel: z.literal('Historical simulation — not a forecast'),
  simulated: z.literal(true),
  live: z.literal(false),
  sections: z.tuple([
    quantReportSectionSchema.extend({ id: z.literal('parameters') }),
    quantReportSectionSchema.extend({ id: z.literal('statistics') }),
    quantReportSectionSchema.extend({ id: z.literal('charts') }),
    quantReportSectionSchema.extend({ id: z.literal('coverage') }),
    quantReportSectionSchema.extend({ id: z.literal('warnings') }),
    quantReportSectionSchema.extend({ id: z.literal('labels') }),
  ]),
});
export type QuantReport = z.infer<typeof quantReportSchema>;

export const quantSeriesSummarySchema = z.object({
  points: z.number().int().nonnegative(),
  first: z.object({ ts: z.string(), equity: decimalText }).nullable(),
  last: z.object({ ts: z.string(), equity: decimalText }).nullable(),
  low: decimalText.nullable(),
  high: decimalText.nullable(),
});
export type QuantSeriesSummary = z.infer<typeof quantSeriesSummarySchema>;

export const quantPublicResultSchema = z
  .object({
    claimLabel: z.literal('Historical simulation — not a forecast'),
    simulated: z.literal(true),
    live: z.literal(false),
    symbol: z.string(),
    window: z.object({ from: z.string(), to: z.string() }),
    coverage: quantCoverageSchema,
    costs: quantBacktestResultSchema.shape.costs,
    totals: quantBacktestResultSchema.shape.totals,
    metrics: quantBacktestMetricsSchema,
    verdict: quantBacktestResultSchema.shape.verdict,
    checks: z.array(quantCheckSchema),
    warnings: z.array(quantBacktestLogLineSchema),
    charts: quantSeriesSummarySchema,
    variantCount: z.number().int().positive().nullable(),
  })
  .strict();
export type QuantPublicResult = z.infer<typeof quantPublicResultSchema>;

export const quantShareStateSchema = z.object({
  runId: z.string(),
  links: z.number().int().nonnegative(),
  active: z.boolean(),
  seq: z.number().int().nonnegative().nullable(),
});
export type QuantShareState = z.infer<typeof quantShareStateSchema>;

export const quantShareCreatedSchema = quantShareStateSchema.extend({
  token: z.string().nullable(),
  path: z.string().nullable(),
  embed: z
    .object({
      snippet: z.string().min(1),
      origins: z.array(z.string().min(1)).min(1),
    })
    .nullable(),
  embedRefusal: z.literal('quant.embed_origins_unset').nullable(),
});
export type QuantShareCreated = z.infer<typeof quantShareCreatedSchema>;

export const quantShareEmbedSchema = z.object({
  snippet: z.string().min(1),
  origins: z.array(z.string().min(1)).min(1),
});
export type QuantShareEmbed = z.infer<typeof quantShareEmbedSchema>;

export const QUANT_QUOTA_RESOURCES = [
  'strategies',
  'versions',
  'concurrent_runs',
  'paper_runs',
  'runs',
  'log_lines',
  'storage',
  'collaborators',
  'notifications',
] as const;
export type QuantQuotaResource = (typeof QUANT_QUOTA_RESOURCES)[number];
export const quantQuotaResourceSchema = z.enum(QUANT_QUOTA_RESOURCES);
const quotaWhole = z.string().regex(/^\d{1,18}$/, 'a whole number as a decimal string');

export const quantQuotaSchema = z.object({
  profile: z.string().nullable(),
  source: z.enum(['assigned', 'default']).nullable(),
  resources: z.array(z.object({ resource: quantQuotaResourceSchema, used: quotaWhole, limit: quotaWhole.nullable() })),
  asOf: z.string(),
});
export type QuantQuota = z.infer<typeof quantQuotaSchema>;

const quotaProfileName = z.string().trim().min(1).max(80);

export const quantQuotaSetInputSchema = z.object({
  profile: quotaProfileName,
  resource: quantQuotaResourceSchema,
  limit: z.string().max(18).nullable(),
  reason: z.string().max(500),
  idempotencyKey: z.string().trim().min(1).max(128),
});
export const quantQuotaSetOutputSchema = z.object({
  profile: z.string(),
  resource: quantQuotaResourceSchema,
  limit: quotaWhole.nullable(),
  setAt: z.string(),
});

export const quantQuotaAssignInputSchema = z.object({
  accountId: z.string().guid(),
  profile: quotaProfileName,
  reason: z.string().max(500),
  idempotencyKey: z.string().trim().min(1).max(128),
});
export const quantQuotaAssignOutputSchema = z.object({ accountId: z.string(), profile: z.string(), assignedAt: z.string() });

export const QUANT_SANDBOX_LIMITS = ['wall_clock_ms', 'memory_bytes', 'output_bytes'] as const;
export type QuantSandboxLimit = (typeof QUANT_SANDBOX_LIMITS)[number];
export const quantSandboxLimitSchema = z.enum(QUANT_SANDBOX_LIMITS);

export const quantQuotaProfileSchema = z.object({
  profile: z.string(),
  limits: z.array(z.object({ resource: quantQuotaResourceSchema, limit: quotaWhole.nullable(), setAt: z.string().nullable() })),
  sandbox: z.array(z.object({ limit: quantSandboxLimitSchema, value: quotaWhole.nullable(), setAt: z.string().nullable() })),
});
export type QuantQuotaProfile = z.infer<typeof quantQuotaProfileSchema>;

export const quantSandboxLimitSetInputSchema = z.object({
  profile: quotaProfileName,
  limit: quantSandboxLimitSchema,
  value: z.string().max(18).nullable(),
  reason: z.string().max(500),
  idempotencyKey: z.string().trim().min(1).max(128),
});
export const quantSandboxLimitSetOutputSchema = z.object({
  profile: z.string(),
  limit: quantSandboxLimitSchema,
  value: quotaWhole.nullable(),
  setAt: z.string(),
});

export const quantLimitsSchema = z.object({
  profile: z.string().nullable(),
  source: z.enum(['assigned', 'default']).nullable(),
  sandbox: z.array(z.object({ limit: quantSandboxLimitSchema, value: quotaWhole.nullable() })),
  ceilings: z.object({ maxOps: quotaWhole.nullable(), maxSource: quotaWhole.nullable() }),
  asOf: z.string(),
});
export type QuantLimits = z.infer<typeof quantLimitsSchema>;

export const quantEscapeCorpusInputSchema = z.object({ profile: quotaProfileName });
export const quantEscapeCorpusSchema = z.object({
  profile: z.string(),
  cases: z.array(
    z.object({
      id: z.string(),
      attack: z.string(),
      language: z.enum(['javascript', 'typescript', 'python']),
      code: z.string().nullable(),
      message: z.string(),
    }),
  ),
  control: z.object({ ok: z.boolean(), code: z.string().nullable(), logs: z.array(z.string()) }),
  asOf: z.string(),
});
export type QuantEscapeCorpus = z.infer<typeof quantEscapeCorpusSchema>;

export const quantTierSchema = z.object({
  profile: z.string(),
  dataFreshnessSeconds: quotaWhole.nullable(),
  priorityClass: quotaWhole.nullable(),
  limits: z.array(z.object({ resource: quantQuotaResourceSchema, limit: quotaWhole.nullable() })),
  setAt: z.string(),
});
export type QuantTier = z.infer<typeof quantTierSchema>;

export const quantTierListSchema = z.object({
  current: z.object({ profile: z.string(), source: z.enum(['assigned', 'default']) }).nullable(),
  tiers: z.array(quantTierSchema),
});
export type QuantTierList = z.infer<typeof quantTierListSchema>;

export const quantTierSetInputSchema = z.object({
  profile: quotaProfileName,
  dataFreshnessSeconds: z.string().max(18).nullable(),
  priorityClass: z.string().max(18).nullable(),
  published: z.boolean(),
  reason: z.string().max(500),
  idempotencyKey: z.string().trim().min(1).max(128),
});
export const quantTierSetOutputSchema = z.object({
  profile: z.string(),
  dataFreshnessSeconds: quotaWhole.nullable(),
  priorityClass: quotaWhole.nullable(),
  published: z.boolean(),
  setAt: z.string(),
});

export const QUANT_PAPER_FEEDS = ['own_venue', 'outside_market'] as const;
export type QuantPaperFeed = (typeof QUANT_PAPER_FEEDS)[number];
export const QUANT_PAPER_LIST_MAX = 50;

export const quantPaperRunSummarySchema = z.object({
  runId: z.string(),
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  state: z.enum(['running', 'stopped']),
  startedAt: z.string(),
  stoppedAt: z.string().nullable(),
  cash: decimalText,
  feed: z.literal('own_venue'),
});
export type QuantPaperRunSummary = z.infer<typeof quantPaperRunSummarySchema>;

export const quantPaperListSchema = z.object({
  runs: z.array(quantPaperRunSummarySchema),
  counts: z.array(z.object({ strategyVersion: z.number().int().positive(), runs: z.number().int().nonnegative() })),
});

export const quantPaperRunSchema = quantPaperRunSummarySchema.extend({
  holdings: z.array(z.object({ symbol: z.string(), qty: decimalText })),
  costs: z.object({ feeRole: z.enum(QUANT_FEE_ROLES), slippageBps: decimalText, delayBars: z.number().int().nonnegative() }),
  symbol: z.string(),
  barSize: z.string(),
  prices: z.object({ venueMarket: z.string().nullable(), test: z.boolean(), unavailable: z.string().nullable() }),
  priced: z.boolean(),
  pricedThrough: z.string().nullable(),
  trades: z.array(quantBacktestTradeSchema),
  equity: z.array(z.object({ ts: z.string(), equity: decimalText })),
  position: z.object({ symbol: z.string(), qty: decimalText }),
  totals: z.object({ startCash: decimalText, fees: decimalText, net: decimalText, endEquity: decimalText }),
  simulated: z.literal(true),
  live: z.literal(false),
  claimLabel: z.literal('Paper — not live performance'),
});
export type QuantPaperRun = z.infer<typeof quantPaperRunSchema>;

export const QUANT_NOTIFY_CHANNELS = ['inapp', 'email', 'sms', 'push'] as const;
export type QuantNotifyChannel = (typeof QUANT_NOTIFY_CHANNELS)[number];
export const QUANT_NOTIFY_UNAVAILABLE_CHANNELS = ['webhook', 'chat'] as const;

export const quantNotifySettingsSchema = z.object({
  strategyId: z.string(),
  channels: z.array(z.enum(QUANT_NOTIFY_CHANNELS)),
  updatedAt: z.string().nullable(),
});
export type QuantNotifySettings = z.infer<typeof quantNotifySettingsSchema>;

export const QUANT_RISK_CAPS = ['depositPercent', 'maxPositionNotional', 'maxDailyLoss', 'equityFloor'] as const;
export type QuantRiskCap = (typeof QUANT_RISK_CAPS)[number];
export const quantRiskCapsSchema = z.object({
  depositPercent: z.string().nullable(),
  maxPositionNotional: z.string().nullable(),
  maxDailyLoss: z.string().nullable(),
  equityFloor: z.string().nullable(),
});
export type QuantRiskCaps = z.infer<typeof quantRiskCapsSchema>;
export const quantRiskScreenSchema = z.object({
  strategyId: z.string(),
  caps: quantRiskCapsSchema,
  floorPolicy: z.enum(QUANT_EQUITY_STOP_POLICIES),
  unset: z.array(z.enum(QUANT_RISK_CAPS)),
  trading: z.object({
    on: z.boolean(),
    version: z.number().int().positive().nullable(),
    offByNewVersion: z.boolean(),
  }),
  latestVersion: z.number().int().positive(),
  updatedAt: z.string().nullable(),
});
export type QuantRiskScreen = z.infer<typeof quantRiskScreenSchema>;

export const QUANT_ALERT_FIELDS = ['strategy', 'version', 'symbol', 'side', 'qty', 'price', 'time'] as const;
export type QuantAlertField = (typeof QUANT_ALERT_FIELDS)[number];
export const QUANT_ALERT_TEMPLATE_MAX = 280;
export const QUANT_ALERT_LIST_MAX = 20;

export const quantAlertSchema = z.object({
  alertId: z.string(),
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  event: z.literal('fill'),
  template: z.string(),
  createdAt: z.string(),
});
export type QuantAlert = z.infer<typeof quantAlertSchema>;

export const quantAlertCreateInputSchema = z.object({
  strategyId: z.string().min(1).max(128),
  strategyVersion: z.number().int().positive(),
  template: z.string().max(QUANT_ALERT_TEMPLATE_MAX * 2),
  ordinal: z.number().int().nonnegative(),
});

export const quantAlertListSchema = z.object({ alerts: z.array(quantAlertSchema) });

export const QUANT_STAGES = [
  'draft',
  'backtested',
  'validated',
  'paper',
  'candidate',
  'live',
  'paused',
  'stopped',
  'killed',
  'retired',
] as const;
export type QuantStage = (typeof QUANT_STAGES)[number];

export const QUANT_GATE_CRITERIA = ['paperMinutes', 'maxDrawdownPercent'] as const;
export type QuantGateCriterion = (typeof QUANT_GATE_CRITERIA)[number];

export const QUANT_GATE_CHECKS = ['outOfSample', 'riskLimits', 'paperDuration', 'maxDrawdown'] as const;
export type QuantGateCheck = (typeof QUANT_GATE_CHECKS)[number];

export const quantGateCheckSchema = z.object({
  check: z.enum(QUANT_GATE_CHECKS),
  status: z.enum(['met', 'not_met', 'not_set']),
  criterion: z.object({ name: z.enum(QUANT_GATE_CRITERIA), value: z.string().nullable() }).nullable(),
  observed: z.string().nullable(),
  runId: z.string().nullable(),
});
export type QuantGateCheckResult = z.infer<typeof quantGateCheckSchema>;

export const quantStageRowSchema = z.object({
  from: z.enum(QUANT_STAGES),
  to: z.enum(QUANT_STAGES),
  at: z.string(),
  runIds: z.array(z.string()),
});
export type QuantStageRow = z.infer<typeof quantStageRowSchema>;

export const quantGateDecisionSchema = z.object({
  decision: z.enum(['approved', 'rejected']),
  at: z.string(),
  runIds: z.array(z.string()),
  criteria: z.array(z.object({ name: z.enum(QUANT_GATE_CRITERIA), value: z.string().nullable() })),
});
export type QuantGateDecision = z.infer<typeof quantGateDecisionSchema>;

export const quantLifecycleSchema = z.object({
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  stage: z.enum(QUANT_STAGES),
  stages: z.array(quantStageRowSchema),
  decisions: z.array(quantGateDecisionSchema),
  gate: z.object({
    approved: z.boolean(),
    unset: z.array(z.enum(QUANT_GATE_CRITERIA)),
    checks: z.array(quantGateCheckSchema),
  }),
  asOf: z.string(),
});
export type QuantLifecycle = z.infer<typeof quantLifecycleSchema>;

export const quantPromoteOutputSchema = z.object({
  decision: quantGateDecisionSchema,
  stage: quantStageRowSchema.nullable(),
  lifecycle: quantLifecycleSchema,
});
export type QuantPromoteOutput = z.infer<typeof quantPromoteOutputSchema>;

export const QUANT_PROMOTION_AUDIT_PAGE = 100;
export const quantPromotionAuditRowSchema = z.object({
  key: z.string(),
  accountId: z.string(),
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  actor: z.string(),
  decision: quantGateDecisionSchema,
  stage: quantStageRowSchema.nullable(),
});
export type QuantPromotionAuditRow = z.infer<typeof quantPromotionAuditRowSchema>;
export const quantPromotionAuditSchema = z.object({
  rows: z.array(quantPromotionAuditRowSchema),
  total: z.number().int().nonnegative(),
  asOf: z.string(),
});
export type QuantPromotionAudit = z.infer<typeof quantPromotionAuditSchema>;

export const QUANT_OWNER_CRITERIA = [
  'gate.paperMinutes',
  'gate.maxDrawdownPercent',
  'oos.minTrades',
  'oos.minReturnPercent',
  'oos.maxDrawdownPercent',
  'oos.maxShortfallPercent',
  /** The largest p-value a result's chance tests may show and still pass (J-algo-dev-02 #8). */
  'oos.maxPValue',
  /** The platform's live switch for strategies (ENGINE E-4, AL-risk-01's `quant.live`): `on`, or blank for off. */
  'live.enabled',
  'library.queuePageSize',
] as const;
export type QuantOwnerCriterion = (typeof QUANT_OWNER_CRITERIA)[number];
export const quantCriteriaSetInputSchema = z.object({
  name: z.enum(QUANT_OWNER_CRITERIA),
  value: z.string().max(20).nullable(),
  toBoot: z.boolean().optional(),
  reason: z.string().max(500),
  idempotencyKey: z.string().trim().min(1).max(160),
});
export const quantCriteriaSchema = z.object({
  criteria: z.array(z.object({ name: z.enum(QUANT_OWNER_CRITERIA), value: z.string().nullable(), source: z.enum(['operator', 'boot']) })),
});

export const QUANT_LIVE_ORDER_SOURCES = ['block', 'signal_entry', 'stop_loss', 'take_profit'] as const;
export const quantLiveOrderTypeSchema = z.object({
  source: z.enum(QUANT_LIVE_ORDER_SOURCES),
  block: z.number().int().positive().nullable(),
  type: z.enum(['market', 'stop', 'take_profit']),
  percent: z.string().nullable(),
  supported: z.boolean(),
  code: z.enum(['trade.order_type_unsupported', 'quant.live_plan_unsupported']).nullable(),
});
export type QuantLiveOrderType = z.infer<typeof quantLiveOrderTypeSchema>;
export const quantLiveCheckSchema = z.object({
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  name: z.string(),
  plan: z.enum(['blocks', 'signal']),
  orderTypes: z.array(quantLiveOrderTypeSchema),
  compiles: z.boolean(),
  liveEnabled: z.boolean(),
  approval: z.object({ required: z.boolean(), allowed: z.boolean() }),
  asOf: z.string(),
});
export type QuantLiveCheck = z.infer<typeof quantLiveCheckSchema>;
