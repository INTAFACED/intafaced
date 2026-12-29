/** A trade in somebody's own words: what they said and what of their account it can be about go in, what they meant comes out. */
import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const figure = z.string().regex(/^-?\d{1,24}(\.\d{1,18})?$/);
/** A moment as their clock showed it: "2026-12-26 08:00". */
const moment = z.string().regex(/^\d{4}-\d\d-\d\d \d\d:\d\d$/);
/** As our own market list names it, so that nothing else can be said through this field. */
const name = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} .&:/()'’+-]{0,39}$/u);

export const SAY_MAX_LETTERS = 400;
export const SAY_MAX_ORDERS = 8;

/** Never who somebody is: no name, address, wallet or id goes along. */
export const sayFactsSchema = z.object({
  /**
   * Everything that can be traded. `also`: what people call it. `coin`: it can be bought itself, not only traded. `price`: for those this can be about.
   * `most`: the highest leverage, for those they named.
   */
  markets: z
    .array(
      z.object({
        market: name,
        also: name.optional(),
        coin: z.literal(true).optional(),
        price: figure.optional(),
        most: figure.optional(),
      }),
    )
    .max(1000),
  /** The market they are looking at. */
  here: name.optional(),
  now: moment.optional(),
  /** `all`: everything they have, their coins too. `trading`: the trading account alone. `profit`: of all open trades. Absent: it couldn't be read. */
  money: z.object({ all: figure, trading: figure, free: figure, waiting: figure.optional(), profit: figure.optional() }).optional(),
  trades: z
    .array(
      z.object({
        market: name,
        side: z.enum(['long', 'short']),
        size: figure,
        value: figure,
        entry: figure,
        leverage: figure,
        margin: figure,
        profit: figure.optional(),
        stop: figure.optional(),
        target: figure.optional(),
        liquidation: figure.optional(),
        opened: moment.optional(),
      }),
    )
    .max(200)
    .optional(),
  coins: z
    .array(
      z.object({
        market: name,
        amount: figure,
        value: figure.optional(),
        /** What one of them cost, and when. */
        paid: figure.optional(),
        bought: moment.optional(),
        /** How many of them a waiting sale holds. */
        waiting: figure.optional(),
      }),
    )
    .max(200)
    .optional(),
  /** Those that wait, in the order in which they are counted from 1. */
  orders: z
    .array(
      z.object({
        market: name,
        coin: z.literal(true).optional(),
        side: z.enum(['buy', 'sell']),
        size: figure,
        price: figure,
        does: z.enum(['open', 'close', 'stop', 'target']),
        /** The leverage it goes in at. Absent: it has none. */
        leverage: figure.optional(),
        stop: figure.optional(),
        target: figure.optional(),
        /** Dollars of theirs that it holds back. */
        holds: figure.optional(),
        placed: moment.optional(),
      }),
    )
    .max(200)
    .optional(),
  ended: z
    .array(
      z.object({
        market: name,
        side: z.enum(['long', 'short']),
        size: figure,
        entry: figure,
        exit: figure,
        result: figure,
        opened: moment,
        closed: moment,
      }),
    )
    .max(20)
    .optional(),
});
export type SayFacts = z.infer<typeof sayFactsSchema>;

/** A figure as it was said, or a sum over such figures: "200", "47500+100", "49300-5%". Whoever shows it works it out and never takes a result from here. */
const sum = z.string().max(80);
export const sayOrderSchema = z.object({
  do: z.enum(['open', 'close', 'flip', 'protect', 'leverage', 'add margin', 'take margin', 'cancel', 'change', 'alert']),
  /** More than one: the same is done to each. */
  markets: z.array(z.string().max(40)).max(60).optional(),
  /** The coin or share itself, or a trade on it. */
  what: z.enum(['trade', 'coin']).optional(),
  side: z.enum(['long', 'short']).optional(),
  size: sum.optional(),
  /** What `size` counts. `margin`: dollars of their own. `position`: dollars, the whole of it. `proceeds`: a share of what order `from` brings in. */
  size_is: z
    .enum(['margin', 'position', 'units', '% of free', '% of trading', '% of all', '$ risk', '% risk', '% of it', 'proceeds'])
    .optional(),
  /** The words that call the money their own, as they stand in the sentence. */
  own: z.string().max(80).optional(),
  from: z.number().int().optional(),
  leverage: sum.optional(),
  /** A price, "3%", "loss 30", "20% of margin", "entry" (where they got in), "even" (break-even) or "none". */
  stop: sum.optional(),
  /** A price, "3%", "gain 30", "20% of margin", "2R" or "none". */
  target: sum.optional(),
  limit: sum.optional(),
  /** It waits until this market reaches this price. */
  when_market: z.string().max(40).optional(),
  when_price: sum.optional(),
  /** Which of the waiting orders. */
  order: z.number().int().optional(),
});
export type SayOrder = z.infer<typeof sayOrderSchema>;

export const saidSchema = z.object({
  /**
   * `ask`: `say` is the question, and no order comes along: there is nothing to press before it is answered. `nothing`: no order and no question.
   * `app`: a question or a wish that the app itself knows how to take.
   */
  kind: z.enum(['order', 'ask', 'answer', 'nothing', 'app']),
  orders: z.array(sayOrderSchema).max(SAY_MAX_ORDERS),
  /** The question or the answer. A figure that had to be worked out stands in it as a sum in braces. */
  say: z.string().max(600),
  /** Short answers to the question. */
  replies: z.array(z.string().max(120)).max(4),
  /** Figures and names of the sentence that belong in no order. A figure that is in no order and not here was lost on the way. */
  aside: z.array(z.string().max(SAY_MAX_LETTERS)).max(20),
});
export type SayRead = z.infer<typeof saidSchema>;
/** What people who say exactly this may mean, and how many of a hundred mean it. */
export const sayMeaningsSchema = z.object({
  meanings: z.array(z.object({ is: z.string().min(1).max(200), of100: z.number().min(0).max(100) })).max(4),
});
/**
 * The same sentence, read twice, each time as if for the first time, and what else its words can mean. What two readings don't agree on is a question for
 * whoever said it, and so is a second meaning that both of them passed over.
 */
export const sayReadsSchema = sayMeaningsSchema.extend({ reads: z.array(saidSchema).length(2) });
export type SayReads = z.infer<typeof sayReadsSchema>;

const FACTS: SayFacts = {
  now: '2026-12-27 17:00',
  markets: [{ market: 'ETH', also: 'Ethereum', coin: true, price: '1580' }],
  money: { all: '14200', trading: '12400', free: '6180' },
  trades: [],
  coins: [],
  orders: [],
};

/** Whether sentences are read here at all, so that nobody waits for a reader that isn't there. */
export const TRADE_SAY_OPEN = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.say.open',
  kind: 'query',
  path: 'say.open',
  access: { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' },
  refusals: {},
  input: z.object({}).strict().optional(),
  output: z.object({ open: z.boolean() }),
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: { userId: 'somebody' } },
  ],
});

export const TRADE_SAY_READ = defineProcedure({
  service: 'svc-trade',
  module: 'trade',
  transport: 'trpc',
  name: 'trade.say.read',
  // A mutation, so that what somebody says never stands in an address or in a log of addresses.
  kind: 'mutation',
  path: 'say.read',
  access: { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' },
  refusals: {
    'trade.say_unset': 'SERVICE_UNAVAILABLE',
    'trade.say_unavailable': 'SERVICE_UNAVAILABLE',
    'trade.say_day_limit': 'TOO_MANY_REQUESTS',
  },
  input: z.object({ text: z.string().min(1).max(SAY_MAX_LETTERS), facts: sayFactsSchema }),
  output: sayReadsSchema,
  samples: [
    { verdict: 'accept', input: { text: 'put 200 bucks into ether', facts: FACTS } },
    { verdict: 'refuse', input: { text: '', facts: FACTS } },
    {
      verdict: 'refuse',
      input: { text: 'put 200 bucks into ether', facts: { ...FACTS, money: { all: 'a lot', trading: '1', free: '1' } } },
    },
  ],
});
