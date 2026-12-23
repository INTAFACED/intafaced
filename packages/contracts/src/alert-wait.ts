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
  .regex(/^\d+(\.\d+)?$/)
  .refine((value) => /[1-9]/.test(value));
const symbol = z.string().min(1).max(64);
const holding = z.enum(['long', 'short']);

export const waitPlanSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('close'), symbol, side: holding, percent: z.number().int().min(1).max(100) }).strict(),
  z.object({ do: z.literal('stop'), symbol, side: holding, price: positive }).strict(),
  z
    .object({
      do: z.literal('order'),
      symbol,
      side: z.enum(['buy', 'sell']),
      size: positive.optional(),
      value: positive.optional(),
      price: positive.optional(),
    })
    .strict()
    .refine((order) => (order.size === undefined) !== (order.value === undefined), 'an order names its size in coins or in dollars'),
]);
export type WaitPlan = z.infer<typeof waitPlanSchema>;

export const waitDraftSchema = z
  .object({
    /** The words the person typed. */
    sentence: z.string().trim().min(1).max(WAIT_SENTENCE_LONGEST),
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

export const WAIT_ANSWERS = ['opened', 'passed'] as const;
export type WaitAnswer = (typeof WAIT_ANSWERS)[number];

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
});
export type AlertWait = z.infer<typeof waitSchema>;
