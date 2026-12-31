import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;
/** Signed in themselves. No key of a program starts a strategy or changes what it may lose. */
const WRITE = { caller: 'person', scope: 'trade:write', module: 'trade', plane: 'fiat' } as const;
/** Stopping is never refused for where somebody is or how far they were checked. */
const STOP = { caller: 'scope', scope: 'trade:write' } as const;

const amount = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const typed = z.string().regex(/^\d{1,15}(\.\d{1,18})?$/);
const runId = z.string().uuid();
const owner = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const time = z.string();
const market = z.string().min(1).max(64);
const quoteLevel = z.object({ price: amount, size: amount });
export const signalQuote = z.object({
  observedAt: z.iso.datetime(),
  sourceAt: z.iso.datetime(),
  receivedAt: z.iso.datetime(),
  stale: z.boolean(),
  bid: quoteLevel.nullable(),
  ask: quoteLevel.nullable(),
});
const TARGETS = ['long', 'short', 'flat'] as const;

/** What a run may do at most. The person sets every one of them before it starts, and only they can raise one. */
export const strategyRunLimitsSchema = z.strictObject({
  /** The largest single order, in dollars. */
  maxOrder: typed,
  /** Everything it holds open at once, in dollars. */
  maxOpen: typed,
  /** Everything it holds open, against what its account is worth. */
  maxLeverage: typed,
  dailyLoss: typed,
  totalLoss: typed,
  ordersPerMinute: z.number().int().min(1).max(60),
  /** `['*']`: every market of the exchange. */
  markets: z.array(market).min(1).max(20),
});
export type StrategyRunLimits = z.infer<typeof strategyRunLimitsSchema>;

/** One thing their wallet has to agree to before the run trades. They come one after the other. */
export const STRATEGY_RUN_STEPS = ['open_account', 'app_fee', 'move_money', 'let_it_trade'] as const;
const toSign = z.object({
  step: z.enum(STRATEGY_RUN_STEPS),
  actionKey: z.string(),
  digest: z.string(),
  typedData: z.object({
    domain: z.record(z.string(), z.union([z.string(), z.number()])),
    types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
    primaryType: z.string(),
    message: z.record(z.string(), z.unknown()),
  }),
});
export const strategyRunSignedSchema = z.object({
  actionKey: z.string().min(3).max(200),
  signature: z.object({
    digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
    signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
    signedBy: owner,
  }),
});

/** A position of a run. `stop`: the order that stands at the exchange and closes all of it, and about what that costs from here. Null: nothing protects it. */
const held = z.object({
  symbol: z.string(),
  side: z.enum(['long', 'short']),
  size: amount,
  stop: z.object({ at: amount, loss: amount }).nullable(),
});

const standing = {
  runId: z.string(),
  name: z.string(),
  /** It may still open something. */
  trades: z.boolean(),
  /**
   * It is stopped, and something that had left before that has no answer yet: an order, or what they signed for its start (`left.arrives`). So it still
   * counts as trading: ask again until this is false.
   */
  isOnItsWay: z.boolean(),
  /** What it holds is being closed, and that goes on until nothing is left. */
  isClosing: z.boolean(),
  /** Null: could not be read just now, which doesn't mean that nothing is open. */
  open: z.array(held).nullable(),
  /** It is over and holds something that it can't close any more, because its permission is gone. They close it themselves: `bringBack` with `closes`. */
  needsThem: z.boolean().optional(),
  /**
   * It ended before it traded, and something they had signed for it is there or can still come. `arrives`: signed, and the exchange hasn't said what
   * became of it. `money`: what lies in its account since, and `bringBack` brings it home. `permission`: the exchange still lists the permission they
   * gave. We never sign with it, and `bringBack` asks for the signature that takes it back. Null for one of these: it couldn't be read. Left out: nothing.
   */
  left: z
    .object({ arrives: z.enum(['money', 'permission']).nullable(), money: amount.nullable(), permission: z.boolean().nullable() })
    .optional(),
};

export const STRATEGY_RUN_ENDS = [
  'user_stop',
  'liquidated',
  'attempts_exhausted',
  'account_frozen',
  'daily_loss',
  'total_loss',
  'person_daily_loss',
  'unprotected',
  'strategy_failed',
  'day_unread',
  'service_away',
  /** The trader it followed can't be followed any more, or nobody could see for minutes what they do. */
  'trader_over',
  'trader_unread',
  'end_time',
] as const;

/** How somebody follows a trader, exactly as svc-follow told it to them (`shown.terms`). */
const followTerms = z.record(z.string().max(40), z.union([z.string().max(40), z.number()]));

export const strategyRunSchema = z.object({
  ...standing,
  /** `waiting`: for their wallet. `over`: it never trades again. */
  state: z.enum(['waiting', 'running', 'over']),
  ended: z.object({ why: z.enum(STRATEGY_RUN_ENDS), words: z.string() }).nullable(),
  /** The one market it trades, on candles this long, and what one trade is worth, in dollars. All null: it follows a trader, and does what they do. */
  symbol: z.string().nullable(),
  intervalMs: z.number().int().nullable(),
  orderValue: amount.nullable(),
  stopPercent: amount,
  /** Whether a strategy of ours decides, alerts that they send themselves, or a trader they follow. */
  source: z.enum(['strategy', 'alert', 'trader']),
  /** The follow in svc-follow that it carries out. Null or left out: it follows nobody. */
  followId: z.string().nullable().optional(),
  /** The trader it follows: their whole address, in small letters. Two traders can look alike when it is shortened. Null or left out: it follows nobody. */
  traderAddress: z.string().nullable().optional(),
  /**
   * What it did about the trader's last trades, by the exchange's own record and by its own refusals. `size`: what was traded for it, "0" for nothing,
   * null while that can't be read. `isOnItsWay`: an order left, and nobody knows yet what became of it. `words`: why nothing was sent for it, or less
   * than was wanted. A trade of theirs that isn't in it: nothing was sent and nothing refused. Left out: it follows nobody.
   */
  did: z
    .array(
      z.object({
        id: z.string(),
        side: z.enum(['buy', 'sell']).nullable(),
        size: amount.nullable(),
        isOnItsWay: z.boolean(),
        words: z.string().nullable(),
      }),
    )
    .optional(),
  /** Up to when it knows the trader, and whether it would open something by that now. Null: it doesn't know them right now, and opens nothing. */
  sees: z.object({ upTo: time, opens: z.boolean() }).nullable().optional(),
  /** The test in the lab that it came from. */
  testId: z.string().nullable(),
  endsAt: z.iso.datetime().optional(),
  /** Since when a key lets alerts in. Null: no alert reaches this run. The key itself is never told again. */
  alertKeySince: time.nullable(),
  /** The account beside their own on which it trades. */
  account: z.string(),
  limits: strategyRunLimitsSchema,
  /** Looser limits wait for a day. Tighter ones hold at once. */
  limitsWaiting: z.object({ limits: strategyRunLimitsSchema, from: time }).nullable(),
  /** What it made, in dollars, with what is open at the price of now, its fees and its funding. Null: could not be read just now. */
  made: z.object({ today: amount, total: amount, worth: amount, asOf: time }).nullable(),
  /** What its account is worth. Known also while what it made today can't be counted (`made` null). Null: could not be read, or a later run has it. */
  worth: amount.nullable().optional(),
  /** What it made in all. It stays known after its account went to a later run, when `made` is null. Null: it never began, or could not be read. */
  madeInAll: amount.nullable().optional(),
  /**
   * Until when it may trade: the exchange lets every permission end. `mayRenew`: from two weeks before that, `renew` asks for the next one. `isOver`: until
   * then it opens and closes nothing, and what is open keeps its stop. Null: it is over, or waits for its first one.
   */
  permission: z.object({ until: time, isOver: z.boolean(), mayRenew: z.boolean() }).nullable().optional(),
  startedAt: time.nullable(),
  stoppedAt: time.nullable(),
  /** The newest signals first, each with what became of it. */
  signals: z.array(z.object({ candle: time, target: z.enum(TARGETS), outcome: z.string().nullable(), quote: signalQuote.optional() })),
  /** What happened, in words, the newest first. */
  log: z.array(z.object({ at: time, words: z.string() })),
  test: z.boolean(),
});
export type StrategyRun = z.infer<typeof strategyRunSchema>;

/** What the lab says about the test that a run takes over, to show before anybody says yes. */
const testBehind = z.object({
  /** The lab's verdict by its name (`VERDICTS` of the lab), and its own sentence about it. */
  verdict: z.string(),
  says: z.string(),
  /**
   * Something needs a yes first, and `yes` didn't name just that: what the lab holds against it, such as a loss or luck, or trades far larger than its
   * own (`isSizeFar`). Nothing was started, signed or stored.
   */
  needsYes: z.boolean(),
  /** One trade is worth more than twice what it was in the test, in dollars or against the money. So the test says little about trades that large. */
  isSizeFar: z.boolean(),
  /** What the test began with and what its first trade was worth, in dollars. They belong beside what the person chose for the run. */
  money: amount,
  orderValue: amount,
  /** Where the test took its profit, checked at the close of a candle. A strategy of ours does the same while it runs. Null: no target. */
  takeProfitPercent: amount.nullable(),
});
/**
 * `sign`: the next thing for their wallet. Null: nothing is left to sign, or `test.needsYes`. `run` is null until their account for it stands.
 * `test` is null once the run stands, and where no test is behind it.
 */
export const strategyRunStartedSchema = z.object({
  run: strategyRunSchema.nullable(),
  sign: toSign.nullable(),
  test: testBehind.nullable(),
  /** Whom it is to follow, until the run stands. `needsYes`: `yes` didn't name just this, and nothing was started, signed or stored. */
  follow: z
    .object({
      followId: z.string(),
      /** Their whole address, in small letters. */
      trader: z.string(),
      verdict: z.string(),
      few: z.boolean(),
      says: z.string(),
      terms: followTerms,
      needsYes: z.boolean(),
    })
    .nullable()
    .optional(),
  /** They follow this trader already, from here or from another device: `run` is that copy, and nothing new was started. */
  alreadyFollowed: z.boolean().optional(),
});

export const strategyRunsNowSchema = z.object({
  /** False: no strategy can be started here. What once ran can still be stopped. */
  canStart: z.boolean(),
  /** A run can follow a trader here. Left out counts as no. */
  canFollow: z.boolean().optional(),
  /** The largest order that any strategy may send here. */
  largestOrder: amount.nullable(),
  /**
   * Nothing of theirs acts by itself, nothing that was told to close is left, and every part of that was read. Only then may anybody say "everything
   * is off".
   */
  isOff: z.boolean(),
  /** Nothing of theirs trades by itself, and that was read too. With `isOff` false, what goes on is a payment or a close, or one of them could not be read. */
  tradesNothing: z.boolean(),
  hasAssistantAccess: z.boolean().optional(),
  runs: z.array(z.object({ ...standing, isCertain: z.boolean() })),
  others: z.array(
    z.object({
      kind: z.enum(['recurring_buy', 'order_in_parts', 'agent_plan', 'assistant', 'armed_entry']),
      id: z.string(),
      /** It may still open something. */
      trades: z.boolean(),
      /** Turned off, and what had left before that may still open something. */
      isOnItsWay: z.boolean(),
    }),
  ),
  /**
   * Could not be read just now, so nobody knows whether something of these still acts. `strategy`: their runs. `start_left`: what is left of a start that
   * they took back before it traded.
   */
  unread: z.array(z.string()),
  /** What goes on, because only the person can end it. */
  stillActs: z.array(
    z.discriminatedUnion('kind', [
      /** Buys or sells from their own wallet. Their signature ends all of one wallet's at once: `onchain_desk.acting.end`. */
      z.object({
        kind: z.literal('wallet_orders'),
        wallet: z.string(),
        orders: z.array(z.string()),
        /** Made with another app. Nobody here knows what they do, so ending these is asked for by name. */
        ofOtherApps: z.array(z.string()),
      }),
      /** Not a trade, so a stop leaves it alone and names it. They end it with `personal_pay.repeat.stop`. */
      z.object({
        kind: z.literal('payment'),
        id: z.string(),
        to: z.string().nullable(),
        amount,
        every: z.string(),
        /** They have stopped it already, and its last payment could still be taken. */
        isStopping: z.boolean(),
      }),
      /** Signed ahead for a later day, such as the next months of a membership. It goes out by itself then, and is no trade either. */
      z.object({
        kind: z.literal('signed'),
        /** The next one. */
        id: z.string(),
        title: z.string(),
        to: z.string().nullable(),
        amount,
        from: time,
        /** So many more of the same come after it. */
        more: z.number().int().nonnegative(),
      }),
    ]),
  ),
});

/** One trade from its opening to its close, in the words the lab uses for the trades of a test, so that both stand side by side. */
const trade = z.object({
  n: z.number().int(),
  symbol: z.string().optional(),
  side: z.enum(['long', 'short']),
  size: amount,
  openedAt: time,
  openPrice: amount,
  /** Null: it is still open. */
  closedAt: time.nullable(),
  closePrice: amount.nullable(),
  fees: amount,
  /** After its fees, with `settled`. Null: still open. */
  net: amount.nullable(),
  /** The exchange closed it by force: what it covered of the loss (above zero), or kept of the money behind it (below zero). Left out: nobody said. */
  settled: amount.optional(),
});
export const strategyRunResultSchema = z.object({
  runId: z.string(),
  testId: z.string().nullable(),
  from: time.nullable(),
  to: time,
  /** What it began with, and what its account really made since, open positions, fees and funding included. */
  money: amount,
  net: amount,
  netPercent: amount,
  /** Paid (below zero) or received over all of it. */
  funding: amount,
  /** All that the exchange covered or kept when it closed trades by force. It is in the `net` of those trades. */
  settled: amount.optional(),
  /** What of `net` neither the trades, what is open now nor the funding explain. Not zero: the page has to say so. */
  unexplained: amount.optional(),
  trades: z.array(trade),
  won: z.number().int(),
  lost: z.number().int(),
  /** Signals that led to no trade, each reason once with how often. */
  skipped: z.array(z.object({ why: z.string(), times: z.number().int() })),
  /**
   * What a run that follows a trader did for each of their trades, as `follow.beside` takes it. `id`: the trade of theirs that an order answers. Null:
   * none, and `why` says what else closed it. `unsent`: nothing was sent for these. `smaller`: something was, and less than their part of it.
   */
  copied: z
    .object({
      money: amount,
      orders: z.array(
        z.object({
          id: z.string().nullable(),
          market: z.string(),
          side: z.enum(['buy', 'sell']),
          size: amount,
          price: amount,
          fee: amount,
          /** The exchange closed it by force: what it covered of the loss, above zero, or kept of the money behind it, below zero. */
          settled: amount.optional(),
          at: time,
          why: z.enum(['stop', 'limit', 'you', 'ended', 'forced']).nullable(),
        }),
      ),
      funding: z.array(z.object({ at: time, amount })),
      unsent: z.array(z.object({ id: z.string(), market: z.string(), at: time, why: z.string() })),
      smaller: z.array(z.object({ id: z.string(), market: z.string(), at: time, why: z.string() })),
    })
    .nullable()
    .optional(),
});

const refusals: Refusals = Object.freeze({
  'quant.signal_runs_off': 'CONFLICT',
  'quant.live_disabled': 'CONFLICT',
  'quant.run_not_found': 'NOT_FOUND',
  'quant.live_run_reused': 'CONFLICT',
  /** This start is over for good, and only a new `runId` goes on. Any other refusal can lift: the same `runId` then goes on where it was. */
  'quant.run_not_signing': 'CONFLICT',
  'quant.live_request_invalid': 'BAD_REQUEST',
  'quant.signal_order_bound': 'BAD_REQUEST',
  'quant.signal_account_in_use': 'CONFLICT',
  /** The lab gave a cost of this test as lower than anybody really pays, so it promises what no trade can keep. */
  'quant.test_without_real_costs': 'CONFLICT',
  'quant.test_without_trades': 'CONFLICT',
  /** They never named the candle or the size, and the test filled it in. Ask them, and say in `named` that they chose. */
  'quant.test_not_named': 'CONFLICT',
  /** The run is on another market, candle or stop than the test it says it takes over. */
  'quant.test_differs': 'CONFLICT',
  'quant.test_unfinished': 'CONFLICT',
  /** The lab says that it knew prices from later, or didn't give the same result twice. No yes helps here. */
  'quant.test_broken': 'CONFLICT',
  /** In this market the exchange closes a trade by force before a stop so far away is met. The words name the market and the widest stop that holds. */
  'quant.stop_too_wide': 'CONFLICT',
  'quant.test_on_made_up_prices': 'CONFLICT',
  'quant.test_unread': 'SERVICE_UNAVAILABLE',
  /** There is no such follow of theirs, or it is over. Only a new one goes on. */
  'quant.follow_not_theirs': 'CONFLICT',
  /** Nobody could say just now what they said yes to. The same call may be made again. */
  'quant.follow_unread': 'SERVICE_UNAVAILABLE',
  /** Anything else that the exchange or the door to it said no to, such as a frozen account. The words say what, and the start keeps its `runId`. */
  'quant.strategy_refused': 'BAD_REQUEST',
  /** It could not be read or asked just now. The same call may be made again. */
  'quant.strategy_unavailable': 'SERVICE_UNAVAILABLE',
});

const RUN = '7b1e4c2a-9d3f-4a6b-8c7d-1e2f3a4b5c6d';
const OWNER = '0x1111111111111111111111111111111111111111';
const LIMITS = {
  maxOrder: '1000',
  maxOpen: '1000',
  maxLeverage: '3',
  dailyLoss: '50',
  totalLoss: '200',
  ordersPerMinute: 6,
  markets: ['BTC-PERP'],
};
const START = {
  runId: RUN,
  owner: OWNER,
  name: 'Averages cross',
  symbol: 'BTC-PERP',
  intervalMs: 3_600_000,
  money: '1000',
  orderValue: '500',
  stopPercent: '1.5',
  source: 'alert' as const,
  testId: null,
  limits: LIMITS,
};
const FOLLOW = '3c9d5b1e-6f2a-4d7c-9e8b-0a1b2c3d4e5f';
const START_FOLLOWING = {
  runId: RUN,
  owner: OWNER,
  name: 'Follows 0x1111',
  source: 'trader' as const,
  followId: FOLLOW,
  yes: { followId: FOLLOW, verdict: 'more', terms: { money: '1000', delaySeconds: 10, mostLoss: '0.5', stop: '0.1' } },
};

const ideaStart = z.object({
  runId,
  owner,
  name: z.string().trim().min(1).max(80),
  symbol: market,
  intervalMs: z.number().int().min(60_000).max(604_800_000),
  /** How much of their practice money it gets, on an account of its own. */
  money: typed,
  /** What one trade is worth. The person names it: there is no "everything" to fall back on. */
  orderValue: typed,
  stopPercent: typed,
  source: z.enum(['strategy', 'alert']),
  /** The finished test in the lab that it takes over. A strategy of ours needs one. */
  testId: z.string().max(100).nullable(),
  endsAt: z.iso.datetime().optional(),
  assistantJob: z.uuid().optional(),
  /** What they chose themselves when they were asked for this run. Whatever the lab says they never named has to be in here. */
  named: z
    .array(z.enum(['interval', 'size']))
    .max(2)
    .default([]),
  /**
   * What they were shown and said yes to. It counts for this test alone, and so for its idea, which never changes once it was tested. `verdict`: what
   * the lab holds against it. `size`: the amounts they were shown. The yes counts for just those, and far larger ones than the tested ones need it.
   * Null: they said yes to nothing.
   */
  yes: z
    .strictObject({
      testId: z.string().max(100),
      verdict: z.string().max(40).nullable(),
      size: z.strictObject({ money: typed, orderValue: typed }).nullable(),
    })
    .nullable()
    .default(null),
  limits: strategyRunLimitsSchema,
  /**
   * The runs of the same test that they saw trade, or wait for a signature, when they pressed for one more beside them. Any other one that stands is
   * the answer, under its own `runId` and with nothing to sign, and nothing begins: it was started from another window or another device just before.
   * A follow has one run.
   */
  beside: z.array(runId).max(100).default([]),
  signed: strategyRunSignedSchema.nullable().default(null),
});
/**
 * A run that follows a trader. Everything it may do stands in the terms of the follow, so it is named only here: its money, its stop, how much it may
 * hold in one market and in all, and what it may lose, for one day as well as in total.
 */
const followStart = z.object({
  runId,
  owner,
  name: z.string().trim().min(1).max(80),
  source: z.literal('trader'),
  followId: z.string().uuid(),
  /** What they were shown and said yes to. It counts for this follow, with just this verdict and just these terms. Null: the answer says what to show. */
  yes: z
    .strictObject({ followId: z.string().uuid(), verdict: z.string().max(40), terms: followTerms })
    .nullable()
    .default(null),
  signed: strategyRunSignedSchema.nullable().default(null),
});

/**
 * Starts a run, one signature after the other. `runId` is the key: the same call made again changes nothing and says what stands, so it is also the
 * answer to "did that work?". `signed` carries the signature for the step that the answer before named.
 */
export const STRATEGY_RUNS_START = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.start',
  kind: 'mutation',
  path: 'strategyRuns.start',
  access: WRITE,
  refusals,
  input: z.discriminatedUnion('source', [ideaStart, followStart]),
  output: strategyRunStartedSchema,
  samples: [
    { verdict: 'accept', input: START },
    { verdict: 'refuse', input: { ...START, money: 1000 } },
    { verdict: 'refuse', input: { ...START, orderValue: undefined } },
    { verdict: 'refuse', input: { ...START, yes: { verdict: 'lost_money', size: null } } },
    { verdict: 'refuse', input: { ...START, limits: { ...LIMITS, dailyLoss: undefined } } },
    { verdict: 'accept', input: START_FOLLOWING },
    { verdict: 'refuse', input: { ...START_FOLLOWING, followId: undefined } },
    { verdict: 'refuse', input: { ...START_FOLLOWING, yes: { followId: FOLLOW } } },
  ],
});

export const STRATEGY_RUNS_LIST = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.list',
  kind: 'query',
  path: 'strategyRuns.list',
  access: READ,
  refusals,
  input: z.object({}),
  // The list has its own observation time. Each run's figures keep their exchange time.
  output: z.object({ runs: z.array(strategyRunSchema), asOf: z.iso.datetime().optional() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 'all' },
  ],
});

/** One run as it stands. `quant.run_not_found` is the answer for a run that was never begun. */
export const STRATEGY_RUNS_GET = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.get',
  kind: 'query',
  path: 'strategyRuns.get',
  access: READ,
  refusals,
  input: z.object({ runId }),
  output: strategyRunSchema,
  samples: [
    { verdict: 'accept', input: { runId: RUN } },
    { verdict: 'refuse', input: { runId: 'mine' } },
  ],
});

/** What it really did, to lay beside the test it came from. */
export const STRATEGY_RUNS_RESULT = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.result',
  kind: 'query',
  path: 'strategyRuns.result',
  access: READ,
  refusals,
  input: z.object({ runId }),
  output: strategyRunResultSchema,
  samples: [
    { verdict: 'accept', input: { runId: RUN } },
    { verdict: 'refuse', input: {} },
  ],
});

/** Ends one run for good. `positions`: what it holds is closed, or stays with its stop at the exchange. Pressed again it changes nothing. */
export const STRATEGY_RUNS_STOP = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.stop',
  kind: 'mutation',
  path: 'strategyRuns.stop',
  access: STOP,
  refusals,
  input: z.object({ runId, positions: z.enum(['close', 'keep']) }),
  output: strategyRunSchema,
  samples: [
    { verdict: 'accept', input: { runId: RUN, positions: 'close' } },
    { verdict: 'refuse', input: { runId: RUN } },
  ],
});

/** Whatever is tighter holds at once, whatever is looser holds in 24 hours. The same limits sent again change nothing. */
export const STRATEGY_RUNS_LIMITS = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.limits',
  kind: 'mutation',
  path: 'strategyRuns.limits',
  access: WRITE,
  refusals,
  input: z.object({ runId, limits: strategyRunLimitsSchema }),
  output: strategyRunSchema,
  samples: [
    { verdict: 'accept', input: { runId: RUN, limits: LIMITS } },
    { verdict: 'refuse', input: { runId: RUN, limits: { ...LIMITS, markets: [] } } },
  ],
});

/**
 * A key for the alerts of one run, shown this once. The one before it ends with it, so whoever lost the answer simply asks again. Whoever has the
 * key can say long, short or flat to this run and nothing else: size, stop and limits are the run's own.
 */
export const STRATEGY_RUNS_NEW_ALERT_KEY = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.newAlertKey',
  kind: 'mutation',
  path: 'strategyRuns.newAlertKey',
  access: WRITE,
  refusals,
  input: z.object({ runId }),
  output: z.object({
    key: z.string(),
    /** Where alerts go, behind the address of the app. */
    path: z.string(),
    /** The message for an alert of a TradingView strategy, ready to paste. A plain alert says long, short or flat in `want` itself. */
    message: z.string(),
  }),
  samples: [
    { verdict: 'accept', input: { runId: RUN } },
    { verdict: 'refuse', input: {} },
  ],
});

/** No alert reaches the run any more. It goes on and keeps what it holds, with its stop. Pressed again it changes nothing. */
export const STRATEGY_RUNS_END_ALERT_KEY = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.endAlertKey',
  kind: 'mutation',
  path: 'strategyRuns.endAlertKey',
  access: STOP,
  refusals,
  input: z.object({ runId }),
  output: strategyRunSchema,
  samples: [
    { verdict: 'accept', input: { runId: RUN } },
    { verdict: 'refuse', input: { runId: 'mine' } },
  ],
});

/** Everything of theirs that trades without them, and whether it is off. */
export const STRATEGY_RUNS_NOW = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.now',
  kind: 'query',
  path: 'strategyRuns.now',
  access: READ,
  refusals,
  input: z.object({}),
  output: strategyRunsNowSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 'now' },
  ],
});

/**
 * Stops everything that trades for them without them: every strategy, repeated buys, orders in parts, the plans of their agents, and assistants. Stops
 * and targets stay. It only turns things off, so it may be pressed as often as somebody likes, also when an answer got lost.
 */
export const STRATEGY_RUNS_STOP_ALL = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.stopEverything',
  kind: 'mutation',
  path: 'strategyRuns.stopEverything',
  access: STOP,
  refusals,
  input: z.object({ positions: z.enum(['close', 'keep']) }),
  output: strategyRunsNowSchema,
  samples: [
    { verdict: 'accept', input: { positions: 'close' } },
    { verdict: 'refuse', input: {} },
  ],
});

/**
 * Brings the money of a run that is over back to their own account: what to sign, and with `signed` it goes. Null: nothing is there any more. With
 * `closes`, what is still open there comes first: `closing` names the one position that this signature closes, and the same question then goes on.
 */
export const STRATEGY_RUNS_BRING_BACK = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.bringBack',
  kind: 'mutation',
  path: 'strategyRuns.bringBack',
  access: WRITE,
  refusals,
  input: z.object({ runId, signed: strategyRunSignedSchema.nullable().default(null), closes: z.boolean().default(false) }),
  output: z.object({
    amount: amount.nullable(),
    sign: toSign.omit({ step: true }).nullable(),
    closing: held.optional(),
    /** Set with `sign`: nothing is there any more, and this takes the permission back that they gave for a start that never traded. */
    takesBack: z.object({ agent: owner }).optional(),
    /**
     * Nothing lies there any more, and of that permission there is still something to say. `arrives`: the exchange hasn't said yet whether it took it.
     * `stays`: this exchange takes none back there, so it stands until it ends by itself. `unread`: it couldn't be read. We never sign with it.
     */
    permission: z.enum(['arrives', 'stays', 'unread']).optional(),
  }),
  samples: [
    { verdict: 'accept', input: { runId: RUN } },
    { verdict: 'refuse', input: { signed: null } },
  ],
});

/** Lets a run go on after its permission ends: what to sign, and with `signed` it counts. Null: nothing to sign, it holds one that lasts. */
export const STRATEGY_RUNS_RENEW = defineProcedure({
  ...base,
  name: 'trade.strategyRuns.renew',
  kind: 'mutation',
  path: 'strategyRuns.renew',
  access: WRITE,
  refusals,
  input: z.object({ runId, signed: strategyRunSignedSchema.nullable().default(null) }),
  output: z.object({ run: strategyRunSchema, sign: toSign.nullable() }),
  samples: [
    { verdict: 'accept', input: { runId: RUN } },
    { verdict: 'refuse', input: { signed: null } },
  ],
});
