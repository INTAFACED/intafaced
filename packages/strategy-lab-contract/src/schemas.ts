import { z } from 'zod';
import { MAX_SOURCE, coinSchema, decimalSchema, figureSchema, hashSchema, intervalSchema, sizeSchema, strategySchema } from './format.js';

const id = z.string();
const time = z.string();
const count = z.number().int().nonnegative();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'a UTC day, as 2026-06-01');

// ---- from an idea to a confirmed strategy ----

/** For what Pine and code cannot say themselves. When the text says something else, the draft is refused. */
export const settingsSchema = z.strictObject({
  coin: coinSchema.optional(),
  interval: intervalSchema.optional(),
  size: sizeSchema.optional(),
  stopPercent: decimalSchema.optional(),
  takeProfitPercent: decimalSchema.optional(),
});
export type Settings = z.infer<typeof settingsSchema>;

export const WAYS_IN = ['words', 'pine', 'code', 'format'] as const;
export type WayIn = (typeof WAYS_IN)[number];

export const draftRequestSchema = z.strictObject({
  from: z.enum(WAYS_IN),
  name: z.string().min(1).max(80).optional(),
  text: z.string().min(1).max(MAX_SOURCE),
  settings: settingsSchema.optional(),
});
export type DraftRequest = z.infer<typeof draftRequestSchema>;

/** One place in the text and what the lab has to say about it. `line` counts from 1. */
export const problemSchema = z.strictObject({ line: count.nullable(), text: z.string(), why: z.string() });
export type Problem = z.infer<typeof problemSchema>;

/** What a sentence often leaves out. The lab fills it in for a test, and says so. */
export const notNamedSchema = z.array(z.enum(['interval', 'size']));
export type NotNamed = z.infer<typeof notNamedSchema>[number];
export const draftReplySchema = z.strictObject({
  draftId: id,
  strategy: strategySchema,
  /** The format in plain sentences, written from the format and not from the text. */
  readBack: z.array(z.string()),
  /** Lines that change nothing here, such as drawings, and differences a trader should know. */
  notes: z.array(problemSchema),
  /** What this person never said. Good enough for a test; a run with money has to ask for each of them and never takes the filled-in value. */
  notNamed: notNamedSchema.optional(),
  /** The money they said a test begins with, in dollars. Whoever asks for the test sends it as its `money`. Missing: they named none. */
  startMoney: decimalSchema.optional(),
  /** The first UTC day a test of this can begin on. `notes` says it when the coin has not been traded for longer. Missing: not known yet, and no reason to wait. */
  earliest: day.optional(),
  /** Roughly how long the first test waits for this coin's past prices. 0: they are here. `notes` says it in words. */
  waitSeconds: count.optional(),
  /** Confirming means sending this back. */
  hash: hashSchema,
});
export type DraftReply = z.infer<typeof draftReplySchema>;
export const confirmRequestSchema = z.strictObject({ hash: hashSchema });
export const strategyReplySchema = z.strictObject({
  strategyId: id,
  hash: hashSchema,
  from: z.enum(WAYS_IN),
  /** Every letter of what this person sent for it, and only they get it back. */
  text: z.string().optional(),
  /** As in the draft that was confirmed last. Missing: not known, which a run has to take as "named nothing". */
  notNamed: notNamedSchema.optional(),
  strategy: strategySchema,
  readBack: z.array(z.string()),
  confirmedAt: time,
});
export type StrategyReply = z.infer<typeof strategyReplySchema>;
export const strategiesReplySchema = z.strictObject({ strategies: z.array(strategyReplySchema) });

// ---- the period ----

/**
 * Ideas of theirs that lose their final check by this, because it shows the days those keep closed. The person said yes to each of them by its name
 * (`wouldLose` of the refusal before). Would another one lose it too, then it is refused again and nothing is lost.
 */
const givesUp = z.array(id).max(50).optional();
export const ideaRequestSchema = z.strictObject({
  name: z.string().min(1).max(80),
  coin: coinSchema,
  interval: intervalSchema,
  /** UTC days. `from` is the first day, `to` the day after the last. */
  from: day,
  to: day,
  /** Tries of this idea made anywhere else. They count too. */
  triesElsewhere: z.number().int().min(0).max(1_000_000).optional(),
  /** Test the whole period and hold nothing back. For days this account has already seen. */
  withoutHeldBack: z.boolean().optional(),
  givesUp,
});
export type IdeaRequest = z.infer<typeof ideaRequestSchema>;
export const candleSourceSchema = z.strictObject({
  source: z.literal('hyperliquid public history'),
  /** `pretend`: made-up prices of a test stack. A screen has to say so. */
  network: z.enum(['mainnet', 'pretend']),
  candles: count,
  sha256: hashSchema,
});
export type CandleSource = z.infer<typeof candleSourceSchema>;
export const ideaReplySchema = z.strictObject({
  ideaId: id,
  name: z.string(),
  coin: coinSchema,
  interval: intervalSchema,
  test: z.strictObject({ from: time, to: time, data: candleSourceSchema }),
  heldBack: z.strictObject({
    from: time,
    to: time,
    /** `spoiled`: this account has seen some of these days in another idea since, so they prove nothing any more. That never changes back. */
    state: z.enum(['closed', 'opened', 'spoiled', 'none']),
    openedAt: time.nullable(),
  }),
  tries: z.strictObject({
    thisIdea: count,
    /** All ideas of this account on this market. The luck check uses this, plus `elsewhere`. */
    thisMarket: count,
    elsewhere: count,
  }),
});
export type IdeaReply = z.infer<typeof ideaReplySchema>;
/** What is left when an idea was deleted. */
export const deletedIdeaReplySchema = z.strictObject({
  ideaId: id,
  coin: coinSchema,
  /** All tries of this account on this market, those that are gone included. They go on counting in the luck check. */
  triesKept: count,
  /** The final check of the deleted idea was used. Its days stay seen. */
  finalUsed: z.boolean(),
  says: z.string(),
});
export type DeletedIdeaReply = z.infer<typeof deletedIdeaReplySchema>;
export const ideasReplySchema = z.strictObject({ ideas: z.array(ideaReplySchema) });

// ---- a test ----

/** All of them are needed. A blank one is refused by name. The app fee is not here: it is INTAFACED's to set. */
export const costsSchema = z.strictObject({
  venueFeeBps: decimalSchema.optional(),
  spreadBps: decimalSchema.optional(),
  slippageBps: decimalSchema.optional(),
  delayMs: z.number().int().min(0).max(86_400_000).optional(),
});
export type CostsRequest = z.infer<typeof costsSchema>;

export const testRequestSchema = z.strictObject({
  strategyId: id,
  /** The money the test starts with, in dollars. */
  money: decimalSchema,
  costs: costsSchema,
});
export type TestRequest = z.infer<typeof testRequestSchema>;

export const VERDICTS = [
  'broken',
  'lost_money',
  'too_little',
  'maybe_luck',
  'fragile',
  'failed_held_back',
  'not_known',
  'nothing_against_it',
] as const;
export type Verdict = (typeof VERDICTS)[number];
export const checkSchema = z.strictObject({
  name: z.string(),
  state: z.enum(['good', 'watch', 'bad', 'not_known']),
  says: z.string(),
});
export type Check = z.infer<typeof checkSchema>;
export const trustSchema = z.strictObject({
  verdict: z.enum(VERDICTS),
  says: z.string(),
  checks: z.array(checkSchema),
  /**
   * Of 100 versions that traded as often, in the same directions and for as long, but began at random moments, so many did at least as well.
   * Each was played through the same candles with the same costs, funding and size, and the same test always gives the same number. None has a
   * stop or a target, because that would end it earlier than the strategy's own trades; the strategy counts with the lower of its real end
   * and the end of its own trades played that way too. A version that lost much trades on with the same dollars, as the strategy could. Up to
   * 5 is what the lab wants to see. Null: nobody can say. There are fewer than 30 trades, or the check `random_moments` is `not_known` and says why.
   */
  luckIn100: count.max(100).nullable().optional(),
  /**
   * False: a cost was given lower than anybody really pays, such as no spread and slippage, or no delay. `says` then speaks of a result
   * "without real costs", the verdict is never `nothing_against_it`, and no run may be started from this test.
   */
  realCosts: z.boolean().optional(),
});
export type Trust = z.infer<typeof trustSchema>;

export const moneySchema = z.strictObject({
  start: figureSchema,
  end: figureSchema,
  /** gross - venueFees - appFees - spread - slippage - delay - funding = net, to the last digit. */
  gross: figureSchema,
  venueFees: figureSchema,
  appFees: figureSchema,
  spread: figureSchema,
  slippage: figureSchema,
  delay: figureSchema,
  /** Positive: paid. Negative: received. */
  funding: figureSchema,
  net: figureSchema,
  netPercent: figureSchema,
  deepestFallPercent: figureSchema,
  trades: count,
  won: count,
  /** The coin itself from the first candle to the last, without costs. */
  coinPercent: figureSchema,
});
export type MoneyReport = z.infer<typeof moneySchema>;

const lostSchema = z.strictObject({ usd: figureSchema, percent: figureSchema });
/** Statistics, rounded to cents, or to the first digit that is not 0. */
const shuffledSchema = z.strictObject({
  histories: count,
  candles: count,
  /** In 1 of 2, 1 of 20 and 1 of 100 histories the deepest fall was this or more. */
  oneIn2: lostSchema,
  oneIn20: lostSchema,
  oneIn100: lostSchema,
  endedBelowStartPercent: figureSchema,
});
/** How much can be lost. Every figure is a loss, as a positive number. */
export const lossSchema = z.strictObject({
  /** The answer in at most five plain sentences. */
  says: z.array(z.string()),
  /** What the test itself saw, at candle closes. */
  seen: z.strictObject({
    deepestFall: lostSchema,
    longestUnderMs: count,
    stillUnder: z.boolean(),
    worstTrade: lostSchema.nullable(),
    longestLosingRow: z.strictObject({ trades: count, usd: figureSchema }),
    /**
     * The UTC day on which the money stood furthest below what it was when that day began, in dollars, and how far that was in percent of it. Null:
     * no day ever stood below its beginning. Missing: the test was made before the lab looked at this.
     */
    worstDay: lostSchema.extend({ day: time }).nullable().optional(),
  }),
  /** The first trade, at its stop and past it. Null: the lab would not send it. */
  oneTrade: z
    .strictObject({
      side: z.enum(['long', 'short']),
      usd: figureSchema,
      atStop: lostSchema,
      gapPercent: figureSchema,
      atGap: lostSchema,
      atTwice: lostSchema,
      atFiveTimes: lostSchema,
    })
    .nullable(),
  /** The test's candles shuffled in pieces. Null: too little to tell. */
  wholeTest: shuffledSchema.nullable(),
  days30: shuffledSchema.nullable(),
  /**
   * What the same trades would have done for somebody who began on another day. Null: too few days, no trade, one that didn't happen, or the money ran
   * out. Missing: the test was made before the lab looked at this.
   */
  starts: z
    .strictObject({
      /** How long each start is looked at, and how much later `later` begins. */
      days: count,
      /** The money at the end of the test for whoever began that many days later. */
      later: figureSchema,
      /** On how many days somebody could have begun. That many days after, the money stood higher for `up` of them and lower for `down`. */
      all: count,
      up: count,
      down: count,
      /** The start that had lost most by then, in percent of its money, below zero. Null: none had lost. */
      worst: z.strictObject({ day: time, percent: figureSchema }).nullable(),
    })
    .nullable()
    .optional(),
});
export type Loss = z.infer<typeof lossSchema>;

export const EXIT_KINDS = ['signal', 'stop', 'target', 'turned', 'end'] as const;
export type ExitKind = (typeof EXIT_KINDS)[number];
export const tradeSchema = z.strictObject({
  n: count,
  side: z.enum(['long', 'short']),
  size: figureSchema,
  decidedAt: time,
  openedAt: time,
  openPrice: figureSchema,
  closedAt: time,
  closePrice: figureSchema,
  exit: z.enum(EXIT_KINDS),
  fees: figureSchema,
  funding: figureSchema,
  net: figureSchema,
});
export type Trade = z.infer<typeof tradeSchema>;

export const testReplySchema = z.strictObject({
  testId: id,
  ideaId: id,
  strategyId: id,
  /** `final`: the held-back period. */
  kind: z.enum(['try', 'final']),
  /** True: this exact test was made before. It is not a new try. */
  repeated: z.boolean(),
  state: z.enum(['running', 'done', 'failed']),
  /** `lab.failed`: it broke on our side. That is no try, and the same test asked for again is worked out again. Any other code is about the strategy. */
  failure: z.strictObject({ code: z.string(), detail: z.string() }).nullable(),
  /** This was the account's n-th try on this market. */
  tryNumber: count,
  from: time,
  to: time,
  data: candleSourceSchema,
  costs: z.strictObject({
    venueFeeBps: figureSchema,
    appFeeBps: figureSchema,
    appFeeLabel: z.string(),
    spreadBps: figureSchema,
    slippageBps: figureSchema,
    delayMs: count,
    funding: z.string(),
  }),
  /** The money it was asked to begin with, as long as `money` below is null. */
  startMoney: figureSchema.optional(),
  money: moneySchema.nullable(),
  trust: trustSchema.nullable(),
  loss: lossSchema.nullable(),
  /** The first 200 entries that did not happen, such as too little money, and how many there were in all. */
  skipped: z.array(z.strictObject({ at: time, why: z.string() })),
  skippedCount: count,
  trades: z.array(tradeSchema),
  /** For a picture only: the money at a candle's close, at most 500 points, with the lowest and the highest of each stretch. */
  curve: z.array(
    z.strictObject({
      at: time,
      money: figureSchema,
      /**
       * What the start money would be worth in the coin itself: all of it bought at the first candle's open and held. Without any cost of buying,
       * selling or funding, so it looks a little better than anybody could have done, while `money` carries every cost. The last one is
       * `coinPercent` above the start.
       */
      held: figureSchema.optional(),
    }),
  ),
  notAPromise: z.string(),
});
export type TestReply = z.infer<typeof testReplySchema>;
export const testsReplySchema = z.strictObject({
  tests: z.array(
    z.strictObject({
      testId: id,
      strategyId: id,
      strategyName: z.string(),
      kind: z.enum(['try', 'final']),
      state: z.enum(['running', 'done', 'failed']),
      tryNumber: count,
      startedAt: time,
      netPercent: figureSchema.nullable(),
      trades: count.nullable(),
      verdict: z.enum(VERDICTS).nullable(),
    }),
  ),
});

// ---- the same strategy on other markets ----

export const elsewhereRequestSchema = z.strictObject({
  coin: coinSchema,
  /** That market's own costs: a smaller market has a wider spread. */
  costs: costsSchema,
  givesUp,
});
export type ElsewhereRequest = z.infer<typeof elsewhereRequestSchema>;
export const marketsReplySchema = z.strictObject({
  from: time,
  to: time,
  /** Every market the strategy was tried on over these days with this money. The first is where it was tried first. */
  markets: z.array(
    z.strictObject({
      testId: id,
      coin: coinSchema,
      net: figureSchema,
      netPercent: figureSchema,
      deepestFallPercent: figureSchema,
      trades: count,
      coinPercent: figureSchema,
      verdict: z.enum(VERDICTS),
    }),
  ),
  /** Markets it was tried on without a result: their tests failed or still run. */
  withoutResult: z.array(coinSchema),
  together: z.strictObject({
    start: figureSchema,
    net: figureSchema,
    /** Null: not known, because a market's money was not kept for every candle. */
    deepestFallPercent: figureSchema.nullable(),
    /** As many separate markets would tell as much. Null: one market, results that never move, or not known. */
    likeSeparate: figureSchema.nullable(),
    /**
     * The best of as many worthless strategies would look worse this many times in 100, by the tries on every market here, and never more
     * than on the best single market. Null: not known or too little to tell, as fewer than 30 trades that are not the same trade again.
     */
    worseIn100: count.nullable(),
  }),
  says: z.array(z.string()),
  notAPromise: z.string(),
});
export type MarketsReply = z.infer<typeof marketsReplySchema>;

// ---- help with the costs ----

export const marketReplySchema = z.strictObject({
  coin: coinSchema,
  /** Decimals the venue allows in a size. */
  sizeDecimals: count,
  spreadBps: figureSchema.nullable(),
  spreadFrom: z.string(),
  venueFeeBps: figureSchema,
  venueFeeFrom: z.string(),
  appFeeBps: figureSchema.nullable(),
  appFeeLabel: z.string().nullable(),
  /** The first day a new idea can start on, for each candle length. */
  earliest: z.array(z.strictObject({ interval: intervalSchema, day: z.string() })),
});

/**
 * A complete idea the lab can read, beside one it could not. `text` is sent as a draft from words when the person taps it, and is read back like
 * any other: nothing runs without their yes. `changed` has to stand beside it, because it is never exactly what they said.
 */
export const OFFER_KINDS = ['almost', 'like_it', 'to_start'] as const;
export const offerSchema = z.strictObject({
  /**
   * `almost`: their own idea, with something left out, filled in or decided. `like_it`: a rule of ours stands where the lab could not read
   * theirs. `to_start`: nothing in the text was a rule, so this is a common idea to begin with.
   */
  kind: z.enum(OFFER_KINDS),
  text: z.string().min(1),
  /** What was left out, changed or filled in, in whole sentences. Never empty. */
  changed: z.array(z.string()).min(1),
});
export type Offer = z.infer<typeof offerSchema>;
export type OfferKind = Offer['kind'];

/** A "no", in the shape of every service. `problems`: the lines of the text the lab didn't understand, with why. */
export const refusalSchema = z.strictObject({
  code: z.string(),
  error: z.strictObject({ code: z.string(), message: z.string() }),
  problems: z.array(problemSchema).optional(),
  /** Only for a text in words that could not become a draft: up to three ideas near it, the nearest first. */
  offers: z.array(offerSchema).max(3).optional(),
  /** Everything was understood and nothing but the stop is missing: their idea as the lab reads it, in the words of `readBack`, without a stop. */
  understood: z.array(z.string()).optional(),
  /** With `lab.held_back_protected`: every idea of theirs that would lose its final check by this, the one with the oldest days first. */
  wouldLose: z.array(z.strictObject({ ideaId: id, name: z.string() })).optional(),
  /** Beside it: the days to ask for instead, so that none of them loses anything. Missing: too few candles would be left. */
  costsNothing: z.strictObject({ from: day, to: day }).optional(),
  /** With `lab.collecting`: roughly how much longer it takes, measured on what came so far. Missing: not known. */
  waitSeconds: count.optional(),
});
export type LabRefusal = z.infer<typeof refusalSchema>;

export const NOT_A_PROMISE = 'This is a calculation over the past. It does not say what will happen, and it is not advice.';
