/**
 * Algo dev contract (J-algo-dev-01): the shapes the customer Algo dev rooms read from svc-quant.
 *
 * Browser safe: nothing here imports Node. Every figure a strategy or run carries is simulated; nothing here is a
 * balance or a ledger amount.
 */
import { z } from 'zod';

/** The quick start on the Algo dev home. Each step is true only when the account's own stored rows show it. */
export const quantQuickStartOutputSchema = z.object({
  strategy: z.boolean(),
  backtest: z.boolean(),
  paperRun: z.boolean(),
});
export type QuantQuickStart = z.infer<typeof quantQuickStartOutputSchema>;

/** One saved strategy as a list shows it: the head of its versions. The service sends more fields; these are read. */
export const quantStrategySummarySchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  version: z.number().int().positive(),
  createdAt: z.string(),
});
export type QuantStrategySummary = z.infer<typeof quantStrategySummarySchema>;

/** `studio.list`: the caller's undeleted strategies, one page. */
export const quantStrategyListOutputSchema = z.object({
  strategies: z.array(quantStrategySummarySchema),
  nextCursor: z.string().nullable(),
});

const decimalText = z.string().regex(/^-?\d+(\.\d{1,18})?$/);

/** Bar sizes a signal rule reads. The same names as the exchange's candle timeframes. */
export const QUANT_BAR_SIZES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
/** How a signal rule sizes its entry: a fixed quantity, a cash amount, or a percent of simulated equity. */
export const QUANT_SIZING_KINDS = ['quantity', 'cash', 'percent_equity'] as const;

/**
 * The no-code builder's signal rules (AL-editor-02). Every numeric input travels as text and may be blank on the way
 * in: the service refuses a blank required input by name (`quant.param_unset`, `quant.sizing_rule_unset`) and a value
 * outside its range (`quant.param_out_of_range`). The exit inputs are optional; blank means no such exit.
 */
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
  /**
   * Pyramiding (AL-orders-02): at most this many entries in one position. Optional; blank or absent means one entry,
   * which is all the moving-average cross ever takes, since it enters only from flat.
   */
  pyramiding: z.string().max(12).optional(),
});
export type QuantSignalRules = z.infer<typeof quantSignalRulesSchema>;

/** One typed input of the signal rules, as the service declares it. Bounds are text so decimals stay exact. */
export const quantRuleInputSchema = z.object({
  name: z.string(),
  type: z.enum(['symbol', 'integer', 'decimal']),
  required: z.boolean(),
  value: z.string(),
  min: z.string().nullable(),
  max: z.string().nullable(),
});

/** `studio.compile`: the source the signal rules generate, and the inputs it declares. Nothing runs. */
export const quantCompileOutputSchema = z.object({
  source: z.string(),
  inputs: z.array(quantRuleInputSchema),
});
export type QuantCompileOutput = z.infer<typeof quantCompileOutputSchema>;

/**
 * A strategy's rules as Studio edits them: order blocks or signal rules (one of the two), the risk block and the
 * simulated starting cash.
 */
export const quantStrategyRulesSchema = z.object({
  cash: decimalText,
  blocks: z.array(z.object({ side: z.enum(['buy', 'sell']), symbol: z.string(), qty: decimalText })),
  modules: quantSignalRulesSchema.nullable(),
  risk: z.object({ maxDrawdown: z.string(), maxNotional: z.string(), kill: z.string() }),
});

/** The head of one saved strategy with its rules: what `studio.save`, `studio.update` and `studio.get` answer. */
export const quantStrategyHeadSchema = quantStrategySummarySchema.merge(quantStrategyRulesSchema).extend({
  clientStrategyId: z.string(),
});
export type QuantStrategyHead = z.infer<typeof quantStrategyHeadSchema>;

/**
 * One saved strategy as the strategy list shows it (AL-editor-01): its head with the folder (one level, blank is the
 * root), description, and the counts the screen keys its next organise (`studio.organise:<id>:<organised>`) and delete
 * (`studio.delete:<id>:<restores>`) with. `deletedAt` is set only in the recycle bin.
 */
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

/** One stored version of a strategy as its page shows it (AL-editor-01): what it held and the note written with it. */
export const quantStrategyVersionSchema = z.object({
  version: z.number().int().positive(),
  name: z.string(),
  createdAt: z.string(),
  source: z.string(),
  blocks: z.array(z.object({ side: z.enum(['buy', 'sell']), symbol: z.string(), qty: z.string() })),
  releaseNote: z.string().default(''),
});
export type QuantStrategyVersion = z.infer<typeof quantStrategyVersionSchema>;

/** `studio.get`: the head and every version, oldest first. */
export const quantStrategyDetailSchema = quantStrategyCardSchema.extend({ versions: z.array(quantStrategyVersionSchema) });
export type QuantStrategyDetail = z.infer<typeof quantStrategyDetailSchema>;

/** `studio.diff`: two versions compared line by line (source, order blocks and signal rules). Derived; nothing stored. */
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

/** A template id: lower-case words joined by dashes, so it reads in a URL and never collides with a strategy id. */
export const quantTemplateIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{1,47}$/);

/**
 * One published version of a first-party starter template (AL-editor-03). Its signal rules leave every number blank:
 * the person fills them in. A release note says what changed in this version.
 */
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

/** `template.list`: the newest version of each published template, one page in id order. */
export const quantTemplateListOutputSchema = z.object({
  templates: z.array(quantTemplateVersionSchema),
  nextCursor: z.string().nullable(),
});

/**
 * One template version with its source (AL-editor-03): the generated source, read only, with each number the template
 * leaves blank written as a named blank.
 */
export const quantTemplateVersionSourceSchema = quantTemplateVersionSchema.extend({ source: z.string() });
export type QuantTemplateVersionSource = z.infer<typeof quantTemplateVersionSourceSchema>;

/** `template.get`: every version of one template, newest first, each with its source. Read only. */
export const quantTemplateDetailSchema = z.object({
  id: quantTemplateIdSchema,
  versions: z.array(quantTemplateVersionSourceSchema).min(1),
});

/** `ops.template.publish`: an operator publishes the next version, with a reason for the audit row. */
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

/**
 * `ops.template.listing`: an operator withdraws a starter template from the list (`listed: false`) or restores it
 * (`listed: true`), with a reason for the audit row. Its published versions are never touched.
 */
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

/**
 * How a backtest fills a signal. The engine reads a signal on a bar's close and fills it at the open of the next bar
 * that trades (ENGINE BT-2, BT-4), so a fill never uses the price the signal was read from. No default: the person
 * chooses it, so the form says what it means.
 */
export const QUANT_FILL_TIMINGS = ['next_open'] as const;
export const QUANT_FEE_ROLES = ['taker', 'maker'] as const;
/** Why an order a strategy placed did not fill. Every one is listed in the result; none is dropped silently. */
export const QUANT_BACKTEST_REJECT_REASONS = ['insufficient_cash', 'no_size', 'unfilled_at_window_end', 'reduce_only'] as const;
/**
 * The modelling choices a run made, listed on its result so the reader sees them (ENGINE BT-5 "the run says so").
 * `long_only` and `averages_over_traded_bars` hold for every run; the rest are listed only when they applied.
 */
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

/**
 * The simulated account's rules (ENGINE RK-5, J-algo-dev-02 #5): one netting position, the leverage the developer picks
 * up to the venue's published maximum, the venue's published maintenance level (the venue closes the position when equity
 * falls to it), and our own margin-call warning, an owner value as a percent of the margin used. The venue's figures are
 * read from the venue for the market and never set here; null is not published. Ours is labelled ours; null is blank.
 */
export const quantAccountRulesSchema = z.object({
  mode: z.literal('netting'),
  /** The venue's perpetual on the strategy's asset whose rules these are (`BTC-PERP`); null: the venue lists none. */
  venueMarket: z.string().nullable(),
  /** The venue's published maximum leverage on that market, in times. */
  maxLeverage: z.string().nullable(),
  /** The venue's published maintenance margin, as a percent of the position's value. */
  maintenancePercent: z.string().nullable(),
  /** Our margin-call warning, not the venue's: the margin level (equity over margin used, in percent) it fires at. */
  marginCallPercent: z.string().nullable(),
  /** The venue the figures came from is a TEST venue. */
  test: z.boolean(),
});
export type QuantAccountRules = z.infer<typeof quantAccountRulesSchema>;
/**
 * The policy a strategy's equity-stop floor applies once equity falls below it (AL-risk-01): reduce-only refuses every
 * new entry and leaves an open position to its own exits; close-out also places one order that closes the position.
 */
export const QUANT_EQUITY_STOP_POLICIES = ['reduce_only', 'close_out'] as const;
export type QuantEquityStopPolicy = (typeof QUANT_EQUITY_STOP_POLICIES)[number];
/** The equity stop on a backtest: the bar it fired on, the policy it applied, and equity at that bar's low. */
export const quantRiskEventSchema = z.object({
  ts: z.string(),
  kind: z.literal('equity_stop'),
  mode: z.enum(QUANT_EQUITY_STOP_POLICIES),
  floor: z.string(),
  equity: z.string(),
});
export type QuantRiskEvent = z.infer<typeof quantRiskEventSchema>;

export const QUANT_MARGIN_EVENTS = ['margin_call', 'venue_close'] as const;
/**
 * Our margin-call warning, or the venue's close of the position at its maintenance level, on a backtest: at the bar price
 * that reached its level (the bar's open when it gapped past), with the margin level there. The venue close's sell fills
 * at that bar price less slippage, as its trade row shows.
 */
export const quantMarginEventSchema = z.object({
  ts: z.string(),
  kind: z.enum(QUANT_MARGIN_EVENTS),
  price: z.string(),
  marginLevelPercent: z.string(),
});
export type QuantMarginEvent = z.infer<typeof quantMarginEventSchema>;

/**
 * A bar backtest of a saved signal-rules strategy (AL-backtest-01, AL-backtest-02). Every cost is a string so a blank
 * one reaches the service and refuses by name: the fee role picks a rate from the published schedule, slippage is in
 * basis points against the order, and delay is a whole number of bars. The run key is derived by the service.
 */
export const quantBacktestInputSchema = z.object({
  strategyId: z.string().min(1),
  strategyVersion: z.number().int().positive(),
  cash: z.string(),
  from: z.string(),
  to: z.string(),
  fillTiming: z.string(),
  costs: z.object({ feeRole: z.string(), slippageBps: z.string(), delayBars: z.string() }),
  /** The out-of-sample split of the window (AL-backtest-04). Absent, the run has no out-of-sample section to judge. */
  split: z.object({ preset: z.string(), outOfSampleFrom: z.string().optional() }).optional(),
  /** Whether the run keeps clear of the owner's holdout. Absent or false, the result says the holdout is not enforced. */
  enforceHoldout: z.boolean().optional(),
  /**
   * Trade on margin (AL-backtest-02): the leverage, a string so a blank one refuses by name. Absent, the run is a cash
   * account that cannot spend more than it holds. The margin rules are the venue's and our warning, never the caller's.
   */
  simulatedAccount: z.object({ leverage: z.string() }).optional(),
  /**
   * A verdict and a variant count are computed by the service, never taken from the caller (ENGINE MT-6, MT-7). A request
   * that still sends them is accepted, the values are ignored, and the result lists them under `ignoredInputs`. Any JSON
   * scalar is taken, so the published schema says what is accepted (a record's input never accepts an unshaped value).
   */
  outOfSampleStatus: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  strategyVariantCount: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
});
export type QuantBacktestInput = z.infer<typeof quantBacktestInputSchema>;

/** How the window splits into an in-sample part and the latest, out-of-sample part (ENGINE BT-9). */
export const QUANT_SPLIT_PRESETS = ['1/2', '1/3', '1/4', 'custom'] as const;
export type QuantSplitPreset = (typeof QUANT_SPLIT_PRESETS)[number];

/**
 * Where the out-of-sample part starts: the latest half, third or quarter of the window, or a chosen instant, moved up to
 * the next bar open so both parts hold whole bars. Null when the split leaves either part without a whole bar.
 */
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
  /** The owner's threshold as it stood when the run finished; null when the check has none or it is blank. */
  threshold: z.string().nullable(),
  /** What the check measured, by name. A null figure is not defined for this run. */
  evidence: z.record(z.string(), z.string().nullable()),
});
export type QuantCheck = z.infer<typeof quantCheckSchema>;

/** One fill of a backtest. `barPrice` is the bar's own price; `price` is after slippage. */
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

/** Which bars the window holds. A gap is a run of bar intervals with no trades on the market; nothing fills inside it. */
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

/** The published rate a backtest charges, with the schedule version it was read from. */
export const quantBacktestFeeSchema = z.object({
  symbol: z.string(),
  version: z.string(),
  makerBps: z.number().int(),
  takerBps: z.number().int(),
});
export type QuantBacktestFee = z.infer<typeof quantBacktestFeeSchema>;

/**
 * A statistic of a run (ENGINE MT-4): a decimal string, or null with the reason it is not defined. Never a zero in place
 * of a missing value.
 */
export const quantMetricSchema = z.object({ value: decimalText.nullable(), reason: z.string().nullable() });
export type QuantMetric = z.infer<typeof quantMetricSchema>;

/** One entry and the exit that closed it, first in first out (ENGINE MT-5). Profit is after fees and slippage. */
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

/**
 * The report of a run (AL-report-01), computed by the engine from the run's own sided trades and equity points, never
 * typed in. Percentages are percent with four places, cut toward zero. Sharpe and Sortino need the owner's risk-free
 * rate; while it is blank they are null with `quant.risk_free_unset` and the rest still show.
 */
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

/**
 * One line of a run's log, derived from the stored run on every read (AL-backtest-03). `warn` marks what a reader must
 * weigh: a gap in the bars, an order that did not fill, a modelling choice that shaped the result. Text is the screen's;
 * the line carries a code and its values.
 */
export const QUANT_BACKTEST_LOG_LEVELS = ['info', 'warn'] as const;
export const quantBacktestLogLineSchema = z.object({
  level: z.enum(QUANT_BACKTEST_LOG_LEVELS),
  code: z.string(),
  ts: z.string().nullable(),
  values: z.record(z.string(), z.string()),
});
export type QuantBacktestLogLine = z.infer<typeof quantBacktestLogLineSchema>;

/** One part of a split run: its window, its own return and drawdown, and the round trips entered inside it. */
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
  /** One point per bar. `marginLevelPercent`: equity over the margin used, on a margin run while a position is held. */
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
  /** Derived from the stored trades and equity on every read, so a run stored before the report existed has one too. */
  metrics: quantBacktestMetricsSchema,
  /** The split the run was asked for, with the instant the out-of-sample part starts. Null: the run was not split. */
  split: z.object({ preset: z.enum(QUANT_SPLIT_PRESETS), outOfSampleFrom: z.string() }).nullable(),
  /** In-sample and out-of-sample figures, derived from the stored equity and trades. Null when the run was not split. */
  sections: z.object({ inSample: quantSampleSectionSchema, outOfSample: quantSampleSectionSchema }).nullable(),
  /**
   * Computed by the service from the out-of-sample section against the owner's criteria as they stood when the run
   * finished. Any blank criterion makes it inconclusive and is named in `unset`; it never reads passed.
   */
  verdict: z.object({
    status: z.enum(QUANT_VERDICT_STATUSES),
    reasons: z.array(z.string()),
    unset: z.array(z.enum(QUANT_VERDICT_CRITERIA)),
    criteria: quantVerdictCriteriaSchema,
  }),
  /** How many distinct runs of this strategy, symbol and bar size the account had finished, this one included. */
  variantCount: z.number().int().positive().nullable(),
  /** Whether the run kept clear of the owner's holdout, and where the holdout began when it did. */
  holdout: z.object({ enforced: z.boolean(), from: z.string().nullable() }),
  /** Fields the request sent that only the service may set; they were ignored. */
  ignoredInputs: z.array(z.string()),
  /** The margin account the run simulated, with the venue's rules and our warning as they stood. Null: a cash account. */
  account: quantAccountRulesSchema.extend({ leverage: z.string() }).nullable(),
  /** Our margin calls and the venue's closes, in the order they happened. */
  marginEvents: z.array(quantMarginEventSchema),
  /** The risk screen's equity stop (AL-risk-01): recorded once, at the first bar whose low took equity below the floor. */
  riskEvents: z.array(quantRiskEventSchema),
  /**
   * The same rules and costs run again from one bar after the window opens, to show how much the result leans on where
   * it starts. Null when it was not made; the `bar_offset` check says why (too few bars, or a run stored before it).
   */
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
/** A run's label: the person's own name for it. Renaming never touches the stored result. */
export const QUANT_RUN_LABEL_MAX = 80;

/**
 * Printable report of one stored bar backtest (AL-report-03). Every section has at least one row, so a print layout
 * has no empty section. Figures stay decimal strings or an explicit "not defined" line. Nothing here is a balance.
 */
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

/** Chart figures for a report or a public page: a summary of the equity series, not a second result. */
export const quantSeriesSummarySchema = z.object({
  points: z.number().int().nonnegative(),
  first: z.object({ ts: z.string(), equity: decimalText }).nullable(),
  last: z.object({ ts: z.string(), equity: decimalText }).nullable(),
  low: decimalText.nullable(),
  high: decimalText.nullable(),
});
export type QuantSeriesSummary = z.infer<typeof quantSeriesSummarySchema>;

/**
 * What a signed-out reader of a share link may see (AL-report-03). The historical-simulation label, the honesty
 * checks, the coverage and the result figures. No account, no strategy source, no run key.
 */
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

/** How many links a run has, and whether one of them is still active. The token is never on this read. */
export const quantShareStateSchema = z.object({
  runId: z.string(),
  links: z.number().int().nonnegative(),
  active: z.boolean(),
  seq: z.number().int().nonnegative().nullable(),
});
export type QuantShareState = z.infer<typeof quantShareStateSchema>;

/**
 * Creating a share link (AL-report-03). `token` and `path` are set only on the call that stored the link. A replay,
 * including one whose reply was lost, does not show the token again. A blank embed-origin list leaves the link and
 * refuses only the snippet.
 */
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

/**
 * Quotas by plan (AL-limits-01). A quota profile is a named row of limits, one per resource; each limit is an owner
 * value, blank reads "not set" and refuses `quant.quota_unset`, `0` refuses every create. A profile is a name, not a
 * price. The order is the order the screen lists them in.
 */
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

/** `quota.get`: the caller's profile, and each resource's usage against its limit (null: not set), counted from stored rows. */
export const quantQuotaSchema = z.object({
  profile: z.string().nullable(),
  source: z.enum(['assigned', 'default']).nullable(),
  resources: z.array(z.object({ resource: quantQuotaResourceSchema, used: quotaWhole, limit: quotaWhole.nullable() })),
  asOf: z.string(),
});
export type QuantQuota = z.infer<typeof quantQuotaSchema>;

const quotaProfileName = z.string().trim().min(1).max(80);

/** `ops.quota.set`: one limit of one profile, blank for "not set", with a reason for the audit row. Keyed by the screen. */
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

/** `ops.quota.assign`: attaches an account to a profile, with a reason for the audit row. */
export const quantQuotaAssignInputSchema = z.object({
  accountId: z.string().guid(),
  profile: quotaProfileName,
  reason: z.string().max(500),
  idempotencyKey: z.string().trim().min(1).max(128),
});
export const quantQuotaAssignOutputSchema = z.object({ accountId: z.string(), profile: z.string(), assignedAt: z.string() });

/**
 * Sandbox limits by plan (AL-limits-02, J-algo-dev-12). Each is an owner value on a quota profile, enforced by the
 * sandbox from outside the strategy: the wall-clock time one run may take in milliseconds, the bytes of text its
 * variables may hold, and the bytes of log output it may write. A blank one refuses every start
 * `quant.sandbox_limit_unset`, naming it, before anything runs; `0` is a deliberate value.
 */
export const QUANT_SANDBOX_LIMITS = ['wall_clock_ms', 'memory_bytes', 'output_bytes'] as const;
export type QuantSandboxLimit = (typeof QUANT_SANDBOX_LIMITS)[number];
export const quantSandboxLimitSchema = z.enum(QUANT_SANDBOX_LIMITS);

/** `ops.quota.profile`: one profile's limits as stored; a resource or sandbox limit with no row reads null (not set). */
export const quantQuotaProfileSchema = z.object({
  profile: z.string(),
  limits: z.array(z.object({ resource: quantQuotaResourceSchema, limit: quotaWhole.nullable(), setAt: z.string().nullable() })),
  sandbox: z.array(z.object({ limit: quantSandboxLimitSchema, value: quotaWhole.nullable(), setAt: z.string().nullable() })),
});
export type QuantQuotaProfile = z.infer<typeof quantQuotaProfileSchema>;

/** `ops.quota.sandbox`: one sandbox limit of one profile, blank for "not set", with a reason for the audit row. */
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

/**
 * `limits.get`: every limit a developer's run meets, with its current value as the sandbox will apply it: the sandbox
 * limits of the plan that applies (null: not set), and the two ceilings every plan shares (the operation budget and the
 * source length, null while the owner has not published them).
 */
export const quantLimitsSchema = z.object({
  profile: z.string().nullable(),
  source: z.enum(['assigned', 'default']).nullable(),
  sandbox: z.array(z.object({ limit: quantSandboxLimitSchema, value: quotaWhole.nullable() })),
  ceilings: z.object({ maxOps: quotaWhole.nullable(), maxSource: quotaWhole.nullable() }),
  asOf: z.string(),
});
export type QuantLimits = z.infer<typeof quantLimitsSchema>;

/**
 * `ops.sandbox.corpus`: the escape corpus run against the sandbox under one profile's limits. Each case is untrusted
 * code that tries to leave the sandbox; each ends in a typed refusal (`code`, never null for a case that was stopped).
 * `control` is an ordinary run after the corpus, which still runs.
 */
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

/**
 * Compute tiers (RC-algo-dev-05, an extension of AL-limits-01). A tier is published on a quota profile: its limits are
 * that profile's, plus two owner values, how fresh the data a run reads is (whole seconds behind the exchange's own
 * prices) and its execution priority class (a higher class starts first). Either may be blank, read "not set". A tier
 * is a name, not a price: pricing, billing and moving to a tier are not here; an operator assigns the profile.
 */
export const quantTierSchema = z.object({
  profile: z.string(),
  dataFreshnessSeconds: quotaWhole.nullable(),
  priorityClass: quotaWhole.nullable(),
  limits: z.array(z.object({ resource: quantQuotaResourceSchema, limit: quotaWhole.nullable() })),
  setAt: z.string(),
});
export type QuantTier = z.infer<typeof quantTierSchema>;

/** `tier.list`: every published tier by profile name, and the profile that applies to the caller (null: none). */
export const quantTierListSchema = z.object({
  current: z.object({ profile: z.string(), source: z.enum(['assigned', 'default']) }).nullable(),
  tiers: z.array(quantTierSchema),
});
export type QuantTierList = z.infer<typeof quantTierListSchema>;

/** `ops.tier.set`: publishes or withdraws the tier on one profile, with its two owner values and a reason. Keyed by the screen. */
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

/**
 * Paper runs on the exchange's own prices (AL-live-01). A paper run keeps going until it is stopped; its fills,
 * position and equity are derived on every read from the venue's own closed candles since it started, by the same
 * engine and costs as a backtest. Our own venue data is the only feed that starts; an outside market feed is listed and
 * refuses `feed.market` (not connected in this build). Nothing here posts to a ledger: every figure is paper.
 */
export const QUANT_PAPER_FEEDS = ['own_venue', 'outside_market'] as const;
export type QuantPaperFeed = (typeof QUANT_PAPER_FEEDS)[number];
/** The published page size of the paper run list. */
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
  /** How many paper runs each version of the strategy has, for the next start's ordinal. */
  counts: z.array(z.object({ strategyVersion: z.number().int().positive(), runs: z.number().int().nonnegative() })),
});

/** `paper.get`: one paper run, its settings and what it did, every figure labelled paper. */
export const quantPaperRunSchema = quantPaperRunSummarySchema.extend({
  holdings: z.array(z.object({ symbol: z.string(), qty: decimalText })),
  costs: z.object({ feeRole: z.enum(QUANT_FEE_ROLES), slippageBps: decimalText, delayBars: z.number().int().nonnegative() }),
  symbol: z.string(),
  barSize: z.string(),
  /**
   * Where the run's prices come from (J-algo-dev-04 #2): the venue's own prints on the spot market we list on the
   * strategy's asset (`venueMarket`, TEST on a TEST venue), never a book of ours. While the venue is not read, `venueMarket`
   * is null and `unavailable` says why: the run is unpriced and nothing fills.
   */
  prices: z.object({ venueMarket: z.string().nullable(), test: z.boolean(), unavailable: z.string().nullable() }),
  /** Whether a closed bar has traded since the start. Before one has, nothing fills: no price is carried over. */
  priced: z.boolean(),
  /** The end of the newest closed bar read, or null before the first. */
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

/**
 * A strategy's notification channels (AL-live-06). In-app notices are always on: the notification centre is ours. Email,
 * SMS and push go out through svc-notify, which refuses by name (`vendor.email`, `vendor.sms`, `vendor.push`) while the
 * platform has no sender, and the notice still appears in the app. A user webhook and chat apps have no sender in this
 * build: choosing one refuses `quant.notify_channel_unavailable` and nothing is saved.
 */
export const QUANT_NOTIFY_CHANNELS = ['inapp', 'email', 'sms', 'push'] as const;
export type QuantNotifyChannel = (typeof QUANT_NOTIFY_CHANNELS)[number];
/** Channels listed so the person sees them, each refused as unavailable: no outbound sender exists for them. */
export const QUANT_NOTIFY_UNAVAILABLE_CHANNELS = ['webhook', 'chat'] as const;

export const quantNotifySettingsSchema = z.object({
  strategyId: z.string(),
  /** The channels chosen, `inapp` always first. */
  channels: z.array(z.enum(QUANT_NOTIFY_CHANNELS)),
  /** When they were last saved, or null when this strategy still has the default (in-app only). */
  updatedAt: z.string().nullable(),
});
export type QuantNotifySettings = z.infer<typeof quantNotifySettingsSchema>;

/**
 * A strategy's risk screen (AL-risk-01). Every cap is the developer's own and starts blank; a blank cap stays blank and is
 * never assumed. The trading switch is off by default, turns on only with every cap set (a refusal names each blank one,
 * `quant.risk_cap_unset`), and holds only for the version it was turned on for: any new version reads it off again.
 */
export const QUANT_RISK_CAPS = ['depositPercent', 'maxPositionNotional', 'maxDailyLoss', 'equityFloor'] as const;
export type QuantRiskCap = (typeof QUANT_RISK_CAPS)[number];
export const quantRiskCapsSchema = z.object({
  /** The share of the account's deposit the strategy may use, in percent above 0 and up to 100. */
  depositPercent: z.string().nullable(),
  /** The largest notional one position may reach, in the strategy's quote currency. */
  maxPositionNotional: z.string().nullable(),
  /** The most the strategy may lose in one UTC day, in the strategy's quote currency. */
  maxDailyLoss: z.string().nullable(),
  /** The equity-stop floor, in the strategy's quote currency: below it the floor policy applies. */
  equityFloor: z.string().nullable(),
});
export type QuantRiskCaps = z.infer<typeof quantRiskCapsSchema>;
export const quantRiskScreenSchema = z.object({
  strategyId: z.string(),
  caps: quantRiskCapsSchema,
  /** What the equity-stop floor does when equity falls below it: reduce-only unless close-out is chosen. */
  floorPolicy: z.enum(QUANT_EQUITY_STOP_POLICIES),
  /** The caps still blank, in screen order. The trading switch refuses while any is listed. */
  unset: z.array(z.enum(QUANT_RISK_CAPS)),
  trading: z.object({
    /** On only while it was turned on for the strategy's newest version. */
    on: z.boolean(),
    /** The version it was last turned on for, or null when it never was. */
    version: z.number().int().positive().nullable(),
    /** True when it was on for an older version and a newer version turned it off. */
    offByNewVersion: z.boolean(),
  }),
  latestVersion: z.number().int().positive(),
  updatedAt: z.string().nullable(),
});
export type QuantRiskScreen = z.infer<typeof quantRiskScreenSchema>;

/**
 * A fill alert (AL-alerts-01): one strategy version, the fill event, and a message template. The template may name only
 * the allow-listed fields in braces; anything else refuses `alert.template_invalid`. The alert stores the version, never
 * a copy of the parameters, so changing the strategy never changes an existing alert: a new version needs its own.
 */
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

/**
 * `alert.create`. The key is `quant.alert:<strategyId>:<account>:<ordinal>`, where the ordinal is the count of the
 * strategy's alerts the screen read when the form opened: a retry after a lost reply reads the same alert.
 */
export const quantAlertCreateInputSchema = z.object({
  strategyId: z.string().min(1).max(128),
  strategyVersion: z.number().int().positive(),
  template: z.string().max(QUANT_ALERT_TEMPLATE_MAX * 2),
  ordinal: z.number().int().nonnegative(),
});

export const quantAlertListSchema = z.object({ alerts: z.array(quantAlertSchema) });

/**
 * The strategy lifecycle and its promotion gate (AL-lifecycle-01, ENGINE section 9). A version's stage is its newest
 * stored stage row; before it has one it is derived from its own stored runs (draft, backtested, validated, paper).
 * Promote asks the gate to move a version from `paper` to `candidate`. The gate reads only stored run rows and the
 * owner's stored criteria, never anything the caller sends and never a Preview room's sample windows.
 */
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

/** The owner's gate criteria (ENGINE LC-3, E-4). Each is blank until an operator sets it; blank blocks promotion. */
export const QUANT_GATE_CRITERIA = ['paperMinutes', 'maxDrawdownPercent'] as const;
export type QuantGateCriterion = (typeof QUANT_GATE_CRITERIA)[number];

/** What the gate checks, in the order the screen lists them. */
export const QUANT_GATE_CHECKS = ['outOfSample', 'riskLimits', 'paperDuration', 'maxDrawdown'] as const;
export type QuantGateCheck = (typeof QUANT_GATE_CHECKS)[number];

export const quantGateCheckSchema = z.object({
  check: z.enum(QUANT_GATE_CHECKS),
  status: z.enum(['met', 'not_met', 'not_set']),
  /** The owner criterion the check is judged against, when it has one; null value: not set. */
  criterion: z.object({ name: z.enum(QUANT_GATE_CRITERIA), value: z.string().nullable() }).nullable(),
  /** What the gate read: a verdict status, a duration in minutes, a percentage, or which risk limits are blank. */
  observed: z.string().nullable(),
  /** The stored run the check read, or null when none counts. */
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

/** `lifecycle.get`: the version's stage, its stored stage rows and gate decisions, and the gate as it reads now. */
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

/**
 * `lifecycle.promote`. Keyed `quant.stage:<strategyId>:v<version>:paper:candidate:<seq>`, where `seq` is the number of
 * gate decisions of this version the screen read: a second press with the same reading replays the first answer.
 */
export const quantPromoteOutputSchema = z.object({
  decision: quantGateDecisionSchema,
  stage: quantStageRowSchema.nullable(),
  lifecycle: quantLifecycleSchema,
});
export type QuantPromoteOutput = z.infer<typeof quantPromoteOutputSchema>;

/**
 * `ops.lifecycle.audit` (AL-lifecycle-01, J-algo-dev-13 #3): every stored gate decision across accounts, newest first,
 * with the stage row it wrote (an approval writes exactly one; a rejection none), who pressed and the owner criteria the
 * gate judged by. An operator read (`admin:read`); it names an account by its id only. At most
 * `QUANT_PROMOTION_AUDIT_PAGE` rows; `total` says how many are stored.
 */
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

/**
 * The owner values an operator sets at runtime (`ops.criteria.set`): the gate's criteria and the out-of-sample
 * criteria a verdict is judged against. Blank is "not set". A row overrides the boot value; with no row, the boot value
 * stands. Every write keeps its actor and reason.
 */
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
  /** How many listings one page of the library review queue holds (AL-library-03); blank refuses the queue. */
  'library.queuePageSize',
] as const;
export type QuantOwnerCriterion = (typeof QUANT_OWNER_CRITERIA)[number];
export const quantCriteriaSetInputSchema = z.object({
  name: z.enum(QUANT_OWNER_CRITERIA),
  value: z.string().max(20).nullable(),
  /** True puts the criterion back to its boot value: the operator's row is removed (the audit row stays). */
  toBoot: z.boolean().optional(),
  reason: z.string().max(500),
  idempotencyKey: z.string().trim().min(1).max(160),
});
export const quantCriteriaSchema = z.object({
  criteria: z.array(z.object({ name: z.enum(QUANT_OWNER_CRITERIA), value: z.string().nullable(), source: z.enum(['operator', 'boot']) })),
});

/**
 * The deploy wizard's compile check (AL-live-02; J-algo-dev-06 #6): what each part of one version would place on a
 * live deploy and whether the live runner can place it. Derived from the stored version; nothing is written.
 */
export const QUANT_LIVE_ORDER_SOURCES = ['block', 'signal_entry', 'stop_loss', 'take_profit'] as const;
export const quantLiveOrderTypeSchema = z.object({
  /** Where the order comes from: an order block, the signal rules' entry, or one of their exits. */
  source: z.enum(QUANT_LIVE_ORDER_SOURCES),
  /** One-based block number for a block; null otherwise. */
  block: z.number().int().positive().nullable(),
  type: z.enum(['market', 'stop', 'take_profit']),
  /** The exit's percentage as stored, for a stop loss or take profit; null otherwise. */
  percent: z.string().nullable(),
  supported: z.boolean(),
  /** The refusal a deploy answers for this part; null when it is supported. */
  code: z.enum(['trade.order_type_unsupported', 'quant.live_plan_unsupported']).nullable(),
});
export type QuantLiveOrderType = z.infer<typeof quantLiveOrderTypeSchema>;
export const quantLiveCheckSchema = z.object({
  strategyId: z.string(),
  strategyVersion: z.number().int().positive(),
  name: z.string(),
  /** `blocks` or `signal`: the live runner trades order blocks only in this build. */
  plan: z.enum(['blocks', 'signal']),
  orderTypes: z.array(quantLiveOrderTypeSchema),
  /** True when every part can be placed live. */
  compiles: z.boolean(),
  /** The platform's live switch as the owner set it now; off when blank. */
  liveEnabled: z.boolean(),
  /**
   * The account's second-approver rule for this version (RC-algo-dev-01; J-algo-dev-06 #3): `required` only while the
   * owner turned the rule on; `allowed` while the rule is off or a different member's approval still matches the version.
   */
  approval: z.object({ required: z.boolean(), allowed: z.boolean() }),
  asOf: z.string(),
});
export type QuantLiveCheck = z.infer<typeof quantLiveCheckSchema>;
