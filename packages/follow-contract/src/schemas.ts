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
  /**
   * Every order that opens or adds has a stop so far from the price: a tenth is "0.1". All stops together stay inside `mostLoss`, so an order that
   * could lose more comes out smaller. Left out: there are none. A copy with practice money always has one, and with one nothing is borrowed: all that
   * is open never comes to more than their own money (`withoutBorrowing`). So the exchange never closes anything by force before its stop.
   */
  stop: asked(part, { least: 0.01, most: 0.5 }, 'Between 0.01 and 0.5.').optional(),
});
export type Terms = z.infer<typeof termsSchema>;
/** Whoever follows with a stop follows with their own money alone, so more than once their money is no choice there. */
export const withoutBorrowing = (terms: Terms): Terms => {
  // Only a comparison: the part itself stays the text it is.
  const atMostOnce = (times: string): string => (Number(times) > 1 ? '1' : times);
  return terms.stop === undefined
    ? terms
    : { ...terms, mostLeverage: atMostOnce(terms.mostLeverage), mostPerMarket: atMostOnce(terms.mostPerMarket) };
};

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
  'not_here',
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
  'stop',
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
  /** Only a longer bar tells whether the price was at a stop while it was there. */
  'stop',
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
  /** Accounts of the same person, by the exchange's own word, from which they do trade. Only beside an address without a trade in this time. */
  elsewhere: z.array(z.object({ address: z.string(), lastTradeAt: instantSchema })).optional(),
  /** The answer in plain sentences, the most important first. */
  says: z.array(z.string()),
  money: amount,
  left: amount.nullable(),
  /** The least and the most, by the worst and the best price each order can have got and by all that nobody knows. Never show `left` without them. */
  between: z.object({ least: amount, most: amount }).nullable(),
  /**
   * The same with every order at the trader's own price, both ends, after every cost. Nobody is that quick, so never show it without `bears`: by what part
   * each price may be worse until nothing of the gain is left, at the lower end. `more`: it was tried no further, and it bears that and more. Null: at the
   * lower end it is no gain. Absent: an older answer.
   */
  atTheirs: z.object({ least: amount, most: amount, bears: z.object({ worse: amount, more: z.boolean() }).nullable() }).optional(),
  /**
   * Measured on their newest `orders` trades with prices of a minute or five: by what part the price was worse for whoever came `seconds` later, on
   * average. Below zero: better. Null: too few have such prices.
   */
  later: z.object({ orders: count, from: instantSchema, seconds: count, worse: amount }).nullable().optional(),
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
      /** Closed by a stop before the trader did. Absent: there were none to be met. */
      stopped: count.optional(),
    })
    .nullable(),
  /** Positions whose size rests on a guess about how much money the trader had, and what the other guess would have left. Null: none. */
  guessed: z.object({ positions: count, otherLeft: amount }).nullable(),
  /** The deepest fall from the highest point before it, as a part of that point: looked at every hour, after every order and after every payment. */
  worstFall: amount.nullable(),
  /** By the known prices it can't have been deeper than this in between. Show it with `worstFall` where the two differ. */
  worstFallAtMost: amount.nullable(),
  /**
   * The hour in which a price moved farthest while they traded it, as a part of the price: 0.13. A stop met on such a way sells where it can and not at
   * its own price. Null: no price of an hour is known. Absent in answers from before.
   */
  sharpest: z.object({ market: z.string(), at: instantSchema, part: amount }).nullable().optional(),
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
  stop: amount.optional(),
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
  /** Why nobody can follow this trader, whatever the terms, in words. Null: somebody can. Absent while it is being read. */
  notToFollow: z.string().nullable().optional(),
  /** Its answer was worked out by an older rule, so none is told. Opened, it is read again. */
  isOld: z.boolean().optional(),
  /** One of the traders that were drawn by lot. It belongs to nobody, so nobody can delete it, and following one begins with a look of one's own. */
  isDrawn: z.boolean().optional(),
});
export type Look = z.infer<typeof lookSchema>;

/** Why something the trader did isn't copied, or not all of it. */
export const whyNotNames = [
  /** They held it before the follower came. */
  'before_you',
  /** Below the smallest order. */
  'too_small',
  /** The follower's own limits, or the exchange's, cut it. */
  'limited',
  /** Nobody can say what part of the trader's money it was. */
  'money_unknown',
  'too_late',
  /** The copy lost it without the trader: a stop took it, or its person closed it. */
  'closed_here',
  /** Nobody could see what they did in between. */
  'missed',
  /** This market can't be traded here. */
  'no_market',
] as const;
const followId = z.string().uuid();

/**
 * What a run with limits in svc-trade asks, on this machine: what to hold now of a trader it follows. `worth`: what its account is worth now. `own`:
 * what of it is its own to open something with. `held`: everything it holds, once no order of its own is on its way, and the dollars it was opened for.
 * A size below zero is a short.
 */
export const wantsAskedSchema = z.strictObject({
  followId,
  worth: amount,
  own: amount,
  /** The part of everything open that this money still carries, 1 for all of it. */
  stays: amount,
  /** What new stops may still take before one of its limits, once all that are there are met. Left out: an order isn't made smaller for that. */
  left: amount.optional(),
  held: z.array(z.strictObject({ market: z.string().min(1).max(40), size: amount, opened: amount })).max(200),
  /** The newest trade of theirs (the number in its `id`) in each market for which an opening left. Left out: whatever was wanted counts as opened. */
  opened: z
    .array(z.strictObject({ market: z.string().min(1).max(40), n: z.number().int().min(0) }))
    .max(200)
    .optional(),
});
export type WantsAsked = z.infer<typeof wantsAskedSchema>;
/**
 * It says what to hold and not what to buy. So an answer that comes twice, late or after a lost one never adds up to more than was meant, and the run
 * alone decides with its own limits whether an order leaves. The rules for whoever takes it:
 * - `asOf`: everything the trader did up to then is in it. When it gets old, nothing opens any more.
 * - Every market that was asked about is in it. One that is missing is an unknown and never a zero.
 * - `id` names the trader's own trade behind it, and the same one always has the same `size`. One `id` opens at most one order. Only when they
 *   turned is it "0" first, until nothing of the old side is held.
 * - After `opensUntil` it only makes a position smaller.
 * - `over`: it can't go on. Everything is "0" then.
 */
export const wantsSchema = z.object({
  followId,
  asOf: instantSchema,
  wants: z.array(
    z.object({
      /** The exchange's own name of the market. */
      market: z.string(),
      size: amount,
      id: z.string().regex(/^follow:[0-9a-f-]{36}:\d+$/),
      opensUntil: instantSchema,
      why: z.enum(whyNotNames).nullable(),
    }),
  ),
  over: z.object({ why: z.enum(['emptied']), words: z.string() }).nullable(),
});
export type Wants = z.infer<typeof wantsSchema>;

/** Whether a follow may run, and what stands against it. A run asks before it begins. */
export const followStandsSchema = z.object({
  is: z.enum(['may_run', 'not_theirs']),
  /** The answer they said yes to: its verdict, its first sentence and its terms. Null: it isn't theirs. */
  shown: z
    .object({ trader: z.string(), verdict: answerSchema.shape.verdict, few: z.boolean(), says: z.string(), terms: takenTermsSchema })
    .nullable(),
});
export type FollowStands = z.infer<typeof followStandsSchema>;

export const followSchema = z.object({
  id: followId,
  /** The answer behind it. */
  lookId: z.string().uuid(),
  address: z.string(),
  terms: takenTermsSchema,
  verdict: answerSchema.shape.verdict,
  madeAt: instantSchema,
  /** Up to when their trades are known. Null: it hasn't begun. */
  asOf: instantSchema.nullable(),
  over: wantsSchema.shape.over,
  /** What they traded since it began, the newest first, and what the copy should hold after each. At most two hundred. */
  trades: z.array(
    z.object({
      id: wantsSchema.shape.wants.element.shape.id,
      market: z.string(),
      side: z.enum(['buy', 'sell']),
      price: amount,
      size: amount,
      tradedAt: instantSchema,
      heardAt: instantSchema,
      /** Null: another trade came before the copy could act on it. */
      hold: amount.nullable(),
      why: z.enum(whyNotNames).nullable(),
    }),
  ),
});
export type Follow = z.infer<typeof followSchema>;

/** Why something was closed that no trade of theirs asked for. */
export const ownNames = ['stop', 'limit', 'you', 'ended', 'forced'] as const;
/** What a copy really did, as svc-trade tells it to its person. */
export const besideAskedSchema = z.strictObject({
  /** What it began with. */
  money: amount,
  orders: z
    .array(
      z.strictObject({
        /** The trade of theirs it answers. Null: none, and `why` says what else it was. */
        id: wantsSchema.shape.wants.element.shape.id.nullable(),
        market: z.string().min(1).max(40),
        side: z.enum(['buy', 'sell']),
        size: amount,
        price: amount,
        /** All that was paid for it. */
        fee: amount,
        /** What the exchange covered of the loss, above zero, or kept of the money behind it, below zero, when it closed it by force. */
        settled: amount.optional(),
        at: instantSchema,
        why: z.enum(ownNames).nullable(),
      }),
    )
    .max(2_000),
  /** What holding cost or brought it. Below zero: it paid. */
  funding: z.array(z.strictObject({ at: instantSchema, amount })).max(5_000),
  /** Trades of theirs for which svc-trade sent nothing. */
  unsent: z.array(wantsSchema.shape.wants.element.shape.id).max(2_000),
});
export type BesideAsked = z.infer<typeof besideAskedSchema>;

export const besideReasons = [
  /** The page takes a likely price after the delay, and the copy got a real one. */
  'price',
  'fees',
  'funding',
  /** The copy had a little more or less money at that moment than the sum. */
  'size',
  /** svc-trade sent nothing: a limit, or it was too late. */
  'unsent',
  ...ownNames,
  ...whyNotNames,
] as const;
export const besideSchema = z.object({
  /** `reading`: ask again in some seconds. `cannot`: `words` says why. */
  state: z.enum(['reading', 'ready', 'cannot']),
  words: z.string().nullable(),
  /** Both end at a full hour, so that holding is paid on both sides. */
  from: instantSchema,
  until: instantSchema.nullable(),
  money: amount,
  /** What is left on each side then, with what is open at the same prices. */
  page: amount.nullable(),
  copy: amount.nullable(),
  /** The largest first. They add up to `copy - page`. */
  reasons: z.array(z.object({ why: z.enum(besideReasons), amount, orders: count, words: z.string() })),
});
export type FollowBeside = z.infer<typeof besideSchema>;
