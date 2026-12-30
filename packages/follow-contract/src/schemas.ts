import { z } from 'zod';

/** Money, sizes and parts cross the wire as decimal strings. A part of something is written as a number of times it: a half is "0.5". */
const amount = z.string().regex(/^-?\d{1,20}(\.\d{1,18})?$/);
const count = z.number().int().nonnegative();
export const instantSchema = z.string().datetime();

const NOT_UNDERSTOOD = 'We did not understand this request.';
const asked = (pattern: RegExp, { least, most }: { readonly least: number; readonly most: number }, words: string) =>
  z
    .string({ error: words })
    .regex(pattern, words)
    // Only a comparison: the amount itself stays the text it is.
    .refine((text) => Number(text) >= least && Number(text) <= most, words);
const part = /^\d{1,3}(\.\d{1,4})?$/;

/** What somebody pasted. Capitals and spaces around it are no other address: the service takes them off, and answers with `address` in small letters. */
export const addressSchema = z
  .string({ error: 'Paste the public address of a trader.' })
  .regex(/^\s{0,20}0[xX][0-9a-fA-F]{40}\s{0,20}$/, 'That is not a whole address. It begins with 0x and has 40 more letters and digits.');

/**
 * How somebody would follow. Everything but the address has a value to begin with, and the answer says which values it rests on.
 */
export const termsSchema = z.object({
  /** Dollars at the start. */
  money: asked(/^\d{1,7}(\.\d{1,2})?$/, { least: 10, most: 1_000_000 }, 'Between $10 and $1,000,000.').default('1000'),
  days: z.number().int().min(14, 'At least 14 days.').max(180, 'At most 180 days.').default(90),
  /** How much later than the trader they trade. */
  delaySeconds: z.number().int().min(0).max(3_600, 'At most an hour.').default(10),
  /** "1": each trade gets the same part of their money as of the trader's. */
  share: asked(part, { least: 0.01, most: 10 }, 'Between a hundredth and ten times the trader’s share.').default('1'),
  /** What the trader holds already when they start. */
  atStart: z.enum(['leave', 'join']).default('leave'),
  mostLeverage: asked(part, { least: 0.1, most: 50 }, 'Between 0.1 and 50 times their money.').default('3'),
  mostPerMarket: asked(part, { least: 0.01, most: 50 }, 'Between 0.01 and 50 times their money.').default('1'),
  /** They stop when this part of their money is lost. "1": never. */
  mostLoss: asked(part, { least: 0.01, most: 1 }, 'Between 0.01 and 1.').default('0.5'),
});
export type Terms = z.infer<typeof termsSchema>;

export const lookRequestSchema = z.object(
  {
    address: addressSchema,
    /** Left out: every value as it is to begin with. */
    terms: termsSchema.optional(),
    /** Reads the trader again, also when the last reading is only some hours old. */
    again: z.boolean().optional(),
  },
  { error: NOT_UNDERSTOOD },
);

/** What takes money off on the way from the trader's result to the follower's, in this order. */
export const stepNames = [
  /** Trades on markets nobody can follow here, money the trader has elsewhere, and what they hold beside futures. */
  'not_followed',
  /** Positions that were open before the follower came. */
  'start',
  /** Trades under the smallest order, and sizes cut to whole lots. */
  'small',
  /** What the follower's own limits stopped. */
  'limits',
  /** The price some seconds later. */
  'later',
  /** The gap between buyers and sellers, which somebody pays who trades at once. */
  'gap',
  /** The exchange's fee for them instead of the trader's. */
  'exchange_fee',
  'app_fee',
] as const;

export const cannotNames = [
  'never_used',
  'trading_key',
  /** It holds the money of many people, so nothing says how large one person's trades would be. */
  'vault',
  'no_trades',
  'no_worth',
  'too_little_known',
  'missing_trades',
  'market_gone',
  'no_prices',
  'no_funding',
  'too_few_followed',
  'too_many_markets',
  'source_wrong',
] as const;

export const assumedNames = [
  'delay',
  'price_after_delay',
  'gap',
  'exchange_fee',
  'app_fee',
  'smallest_order',
  'share',
  'limits',
  'at_start',
  'closed_at_end',
  'holding_cost',
  /** The exchange closes everything once too little money is left behind it. */
  'by_force',
  'loss_looked_at_hourly',
] as const;

/**
 * What a gain rests on, and nobody could establish. With one of these it is never told as a gain. Each of them stands in `unknown` too, with its words.
 */
export const unsureNames = [
  /** The exchange closed everything on the way, or may have. */
  'forced',
  'funding',
  /** Trades on a market the exchange has closed since. */
  'market_gone',
  /** More than a small part of what they traded was where nobody can follow here: coins, or another list of markets. */
  'markets_left_out',
  /** On some of their markets each position has money of its own, and it can be gone alone. */
  'own_margin',
  'missing_trades',
  'no_price',
  /** What was open at the end was closed at a price from hours before. */
  'prices_end',
  /** Which money stood behind their futures, or how much of it there was when they opened a position. */
  'their_money',
  /** The same person has other accounts there. */
  'sub_accounts',
  /** So few finished trades that it may just as well be luck. */
  'few_trades',
] as const;

export const unknownNames = [
  ...unsureNames,
  'other_accounts',
  'reasons',
  'future',
  'depth',
  'history_cut',
  'coarse_prices',
  'gap_unknown',
  'their_result',
  /** How deep it fell between two looks. */
  'falls_between',
] as const;

const said = <const T extends readonly [string, ...string[]]>(names: T) => z.object({ what: z.enum(names), words: z.string() });

export const answerSchema = z.object({
  /** The time that was looked at. It is shorter than asked for where the exchange no longer tells of older trades. */
  from: instantSchema,
  until: instantSchema,
  /**
   * `more`: a gain, with every price of the delay at its worst, and everything it rests on is established. Only then anything here may look like a
   * gain. `less`: a loss, with every price at its best. `unclear`: neither of them. `cannot`: nobody can say, and `left` is null.
   */
  verdict: z.enum(['more', 'less', 'unclear', 'cannot']),
  /** Why nobody is told for sure that it was a gain. */
  unsure: z.array(z.enum(unsureNames)),
  cannot: z.enum(cannotNames).nullable(),
  /** The answer in plain sentences, the most important first. */
  says: z.array(z.string()),
  money: amount,
  left: amount.nullable(),
  /** The least and the most, by the worst and the best price each order can have got and by all that nobody knows. Never show `left` without them. */
  between: z.object({ least: amount, most: amount }).nullable(),
  trader: z.object({
    /** What they made themselves by the exchange's own record, as a part of what they had. Null: it doesn't say. */
    made: amount.nullable(),
    /** The same on the follower's money, in dollars. It is where `steps` begins. */
    onYourMoney: amount.nullable(),
  }),
  /** What the same money would have become in Bitcoin, bought at the start and left alone, before costs. Null: its price of that time is gone. */
  inBitcoin: amount.nullable(),
  /** From `money + trader.onYourMoney` down to `left`, to the last digit. Without `onYourMoney` there is no first step, and `began` says where it begins. */
  steps: z.array(z.object({ step: z.enum(stepNames), amount })),
  began: amount.nullable(),
  paid: z.object({ exchangeFees: amount, appFees: amount, funding: amount }).nullable(),
  orders: z
    .object({
      sent: count,
      dollars: amount,
      closed: count,
      closedWithGain: count,
      /** Trades of the trader that were too small to copy. */
      tooSmall: count,
      limited: count,
    })
    .nullable(),
  /** Positions whose size rests on a guess about how much money the trader had, and what the other guess would have left. Null: none. */
  guessed: z.object({ positions: count, otherLeft: amount }).nullable(),
  /** The deepest fall from the highest point before it, as a part of that point: looked at every hour, after every order and after every payment. */
  worstFall: amount.nullable(),
  /** By the known prices it can't have been deeper than this in between. Show it with `worstFall` where the two differ. */
  worstFallAtMost: amount.nullable(),
  /** When the loss limit ended it. */
  stoppedAt: instantSchema.nullable(),
  /** When the exchange closed everything by force. */
  forcedAt: instantSchema.nullable(),
  /** The same with other delays. `least`: at worst, at any moment up to that delay. `gain`: a sure one. */
  delays: z.array(z.object({ seconds: count, left: amount, least: amount, gain: z.boolean() })),
  /** The same, begun on other days of that time. */
  starts: z.array(z.object({ from: instantSchema, left: amount, least: amount, gain: z.boolean() })),
  /** With this much at the start nine of ten trades that opened or added were copied: tried with the same sum. Null: no such amount was found. */
  enough: amount.nullable(),
  /** Day by day what they had, and what the same money in Bitcoin was worth at that moment. Null or absent: its price of then is gone. */
  worth: z.array(z.object({ at: instantSchema, dollars: amount, bitcoin: amount.nullable().optional() })),
  /** All that was taken as given. */
  assumed: z.array(said(assumedNames).extend({ value: z.string() })),
  /** All that nobody can know from public data, and what was missing this time. */
  unknown: z.array(said(unknownNames).extend({ count: count.nullable() })),
});
export type FollowAnswer = z.infer<typeof answerSchema>;

/** What is certain once their trades are read, minutes before anybody can say what following them would have left. */
export const soFarSchema = z.object({
  /** Since when it counts: later than asked for where the exchange no longer tells of older trades. */
  from: instantSchema,
  trades: count,
  markets: count,
  lastTradeAt: instantSchema.nullable(),
  /** As in the answer. Where so little of their trades is known that there will be none, it tells of all the time that was asked for. */
  trader: answerSchema.shape.trader,
  /** Since when `trader` counts. */
  madeSince: instantSchema,
});
export type SoFar = z.infer<typeof soFarSchema>;

/** The terms an answer rests on, with every value filled in. */
const takenTermsSchema = termsSchema.extend({
  money: amount,
  share: amount,
  mostLeverage: amount,
  mostPerMarket: amount,
  mostLoss: amount,
});

export const lookSchema = z.object({
  id: z.string().uuid(),
  address: z.string(),
  terms: takenTermsSchema,
  state: z.enum(['reading', 'ready', 'failed']),
  /**
   * While it is being read: how much of it is there, in parts of a hundred, and how many looks go first. `lately`: the newest few that had to be
   * read, and how many seconds the quickest and the longest of them took once it was their turn. Null: there was none within a day.
   */
  progress: z
    .object({
      percent: z.number().int().min(0).max(100),
      before: count,
      words: z.string(),
      lately: z.object({ looks: count.min(1), least: count, most: count }).nullable(),
    })
    .nullable(),
  /** Once their trades are there: while the rest is being read, and beside an answer that nobody can say more. */
  soFar: soFarSchema.nullable(),
  /** Why it failed, in words. */
  why: z.string().nullable(),
  answer: answerSchema.nullable(),
  askedAt: instantSchema,
  /** When the trader's trades were read. */
  readAt: instantSchema.nullable(),
});
export type Look = z.infer<typeof lookSchema>;

/**
 * One trade of a trader somebody follows, for whoever turns it into an order: a run with limits in svc-trade. Nothing sends this yet.
 *
 * It says what to hold and not what to buy. So a signal that comes twice, late or after a lost one never adds up to more than was meant, and the
 * run alone decides with its own limits whether an order leaves. The rules for whoever takes it:
 * - `id` names the trade, and the same trade always has the same one. One `id` leads to one order at most.
 * - After `notAfter` it opens or adds nothing any more. One that only makes a position smaller is still carried out.
 * - `hold` is measured by the money of the run at that moment. Below the smallest order nothing is sent, unless it closes the position.
 */
export const signalSchema = z.object({
  id: z.string().regex(/^follow:[0-9a-f-]{36}:\d+:(buy|sell)$/),
  followId: z.string().uuid(),
  /** The exchange's own name of the market. */
  market: z.string().min(1).max(40),
  did: z.enum(['opened', 'added', 'reduced', 'closed', 'turned']),
  /** The position to hold after it, as so many times the money of the run. Below zero: a short. "0": none. */
  hold: amount,
  /** Whether it can only make a position smaller. */
  onlySmaller: z.boolean(),
  /** What the trader got. An order far from it is a worse trade than theirs. */
  traderPrice: amount,
  tradedAt: instantSchema,
  seenAt: instantSchema,
  notAfter: instantSchema,
});
export type FollowSignal = z.infer<typeof signalSchema>;
