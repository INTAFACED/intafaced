import { z } from 'zod';

/**
 * What an alert waits for when it isn't one price: one side, above or below another, on a candle or right now. "RSI 14 below 30 on 1h",
 * "EMA 21 above EMA 50" and "the price through my line" are all this one shape. What each side is worth works out `@intafaced/conditions`,
 * with the chart's own arithmetic.
 */

export const WATCH_FRAMES = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;
export type WatchFrame = (typeof WATCH_FRAMES)[number];
export const WATCH_FRAME_MS: Readonly<Record<WatchFrame, number>> = {
  '1m': 60_000,
  '5m': 300_000,
  '15m': 900_000,
  '1h': 3_600_000,
  '4h': 14_400_000,
  '1d': 86_400_000,
};

/** What a market says about itself right now, and no candle holds. `funding`: the share a long pays an hour. `interest`: dollars. `move`: the share in 24 hours. */
export const MARKET_FACTS = ['funding', 'interest', 'move'] as const;
export type MarketFact = (typeof MARKET_FACTS)[number];

const level = z
  .string()
  .max(40)
  .regex(/^-?\d+(\.\d+)?$/);
const spot = z.object({ t: z.number().int().min(0).max(8.64e15), p: z.number().positive().max(1e15) }).strict();

export const watchSideSchema = z.discriminatedUnion('is', [
  z.object({ is: z.literal('price') }).strict(),
  z.object({ is: z.literal('level'), value: level }).strict(),
  z
    .object({
      is: z.literal('study'),
      id: z.string().regex(/^[a-z]{2,8}$/),
      /** As the person set it, in the order the chart names them. */
      set: z.array(z.number().finite()).max(6),
      /** Which of its lines, counted from 0. */
      line: z.number().int().min(0).max(5),
    })
    .strict(),
  /** A formula somebody wrote, in the words of `own-line.ts`: a number, or a condition, which is 1 while it holds and 0 while it doesn't. */
  z
    .object({
      is: z.literal('own'),
      text: z.string().min(1).max(400),
      /** What they call it. Without one it goes by its text. */
      name: z
        .string()
        .regex(/^[^\p{C}]{1,40}$/u)
        .optional(),
    })
    .strict(),
  /** Two spots of a line that somebody drew. It goes on past both. `log`: it was straight on a chart with a logarithmic scale. */
  z.object({ is: z.literal('line'), from: spot, to: spot, log: z.literal(true).optional() }).strict(),
  z.object({ is: z.literal('fact'), fact: z.enum(MARKET_FACTS) }).strict(),
]);
export type WatchSide = z.infer<typeof watchSideSchema>;

export const watchSchema = z
  .object({
    what: watchSideSchema,
    way: z.enum(['above', 'below', 'through']),
    than: watchSideSchema,
    /** The candles it is worked out on. Null where no candle is asked: only the price, a number and what the market says now. */
    frame: z.enum(WATCH_FRAMES).nullable(),
    /** `close`: a finished candle decides. `touch`: it rings as soon as it is so, also when the candle takes it back. */
    on: z.enum(['close', 'touch']),
  })
  .strict()
  .refine(({ what }) => what.is !== 'level' && what.is !== 'line', 'a number or a line alone never changes')
  .refine(({ what, than }) => what.is !== 'fact' || than.is === 'level', 'what the market says is compared with a number')
  .refine(({ what, than }) => what.is !== 'price' || than.is !== 'price', 'the price is never beside itself')
  .refine(({ than }) => than.is !== 'fact', 'what the market says stands first')
  .refine(({ what, frame }) => (what.is === 'fact') === (frame === null), 'candles are named where they decide')
  .refine(({ frame, on }) => frame !== null || on === 'touch', 'without a candle nothing closes')
  .refine(({ than }) => than.is !== 'line' || than.from.t !== than.to.t, 'a line needs two moments');
export type Watch = z.infer<typeof watchSchema>;

/** Whether two conditions ask the same, in whichever order their parts are written. */
export function sameWatch(a: Watch | null, b: Watch | null): boolean {
  if (!a || !b) return a === b;
  const [one, other] = [watchSchema.safeParse(a), watchSchema.safeParse(b)];
  return one.success && other.success && JSON.stringify(one.data) === JSON.stringify(other.data);
}
