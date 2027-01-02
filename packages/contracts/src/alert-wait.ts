import { z } from 'zod';

/** A price alert that carries an order: when it happens the person is asked, and nothing is sent without them. */

export const WAIT_FRAMES = ['1h', '4h', '1d'] as const;
export type WaitFrame = (typeof WAIT_FRAMES)[number];
export const WAIT_FRAME_MS: Readonly<Record<WaitFrame, number>> = { '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000 };

/** The owner's bound for a waiting order: it ends after three days at most. */
export const WAIT_LONGEST_MS = 3 * 86_400_000;
export const WAIT_SENTENCE_LONGEST = 200;

const positive = z
  .string()
  .max(64)
  .regex(/^(\d*[1-9]\d*(\.\d+)?|\d+\.\d*[1-9]\d*)$/);
const symbol = z.string().min(1).max(64);
const holding = z.enum(['long', 'short']);

/** Percent of the price the order goes in at: "2" is 2 %. For an order whose price nobody knows yet, because it waits for a condition and not for a price. */
const away = positive.refine((percent) => Number(percent) < 100, 'less than the whole price');
/** The stop and the target go out with the order, or the order doesn't go out. */
const order = z
  .object({
    do: z.literal('order'),
    symbol,
    side: z.enum(['buy', 'sell']),
    price: positive.optional(),
    stop: positive.optional(),
    target: positive.optional(),
    stopAway: away.optional(),
    targetAway: away.optional(),
  })
  .strict();
/** One stop and one target at most: at a price, or so far away. */
const exits = (one: {
  stop?: string | undefined;
  stopAway?: string | undefined;
  target?: string | undefined;
  targetAway?: string | undefined;
}): boolean => !(one.stop && one.stopAway) && !(one.target && one.targetAway);
const ONE_EXIT = 'a stop stands at a price or so far away, never both';

/** An order names its size in coins, in dollars, or by what it may lose at its stop. */
export const waitPlanSchema = z.union([
  z.object({ do: z.literal('close'), symbol, side: holding, percent: z.number().int().min(1).max(100) }).strict(),
  z.object({ do: z.literal('stop'), symbol, side: holding, price: positive }).strict(),
  order.extend({ size: positive }).refine(exits, ONE_EXIT),
  order.extend({ value: positive }).refine(exits, ONE_EXIT),
  order
    .extend({ risk: positive })
    .refine((one) => exits(one) && (one.stop !== undefined || one.stopAway !== undefined), 'a size from a risk needs one stop'),
]);
export type WaitPlan = z.infer<typeof waitPlanSchema>;

export const waitDraftSchema = z
  .object({
    /** The words the person typed. */
    sentence: z.string().max(WAIT_SENTENCE_LONGEST).regex(/\S/),
    /** The candle whose close decides. Null: the price only has to be reached. */
    frame: z.enum(WAIT_FRAMES).nullable(),
    plan: waitPlanSchema,
    /** The trading account the plan is about, and how much it held in the plan's market when the person wrote the sentence. */
    owner: z
      .string()
      .regex(/^0x[0-9a-f]{40}$/)
      .nullable(),
    held: positive.nullable(),
  })
  .strict()
  .refine((wait) => wait.plan.do === 'order' || wait.held !== null, 'a plan for a position names its size');
export type WaitDraft = z.infer<typeof waitDraftSchema>;

/** `opened`: one page took the order to send it, and nobody else may. `passed`: the person said no. */
export const WAIT_ANSWERS = ['opened', 'passed'] as const;
export type WaitAnswer = (typeof WAIT_ANSWERS)[number];
/** Somebody answered before, so this order isn't theirs to send. */
export const WAIT_ANSWERED = 'alert.wait_answered';
/** It was written on the exchange we traded on before, so it ended and may not go out. */
export const WAIT_MOVED = 'alert.wait_moved';

export const waitSchema = z.object({
  sentence: z.string(),
  frame: z.enum(WAIT_FRAMES).nullable(),
  plan: waitPlanSchema,
  owner: z.string().nullable(),
  held: z.string().nullable(),
  /** What happened, once it did: the price, when, and the span nobody was watching if this came late. */
  fired: z
    .object({ price: z.string(), at: z.string(), late: z.object({ from: z.string(), to: z.string() }).nullable() })
    .nullable()
    .optional(),
  /** Set when it ended and nobody could tell whether it happened. */
  unread: z.object({ from: z.string(), to: z.string() }).nullable().optional(),
  answer: z.enum(WAIT_ANSWERS).nullable().optional(),
  /** The try that took it. Only that one may ask for it again, and only that one may say that nothing went out. */
  by: z.string().nullable().optional(),
  /** The exchange it was written on, filled in by our service. One without it was written before our service kept that. */
  venue: z.string().nullable().optional(),
  /** When it ended because we trade on another exchange since: its price and its position were the old one's. */
  moved: z.string().nullable().optional(),
});
export type AlertWait = z.infer<typeof waitSchema>;
