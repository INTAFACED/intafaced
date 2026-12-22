import { z } from 'zod';
import { decimalString, positiveDecimal } from '../instruments.js';
import { accountRefSchema, parseRef, refSchema } from './ref.js';

export const guardSchema = z
  .object({
    account: accountRefSchema,
    target: z.object({ ref: refSchema, version: z.string().min(1).max(200) }).strict(),
    side: z.enum(['buy', 'sell']),
    size: positiveDecimal,
    reduceOnly: z.boolean(),
    worstPrice: positiveDecimal,
    maxFee: decimalString,
    quotedAt: z.iso.datetime({ precision: 3 }),
    maxAgeMs: z.number().int().positive().max(60_000),
    deadline: z.iso.datetime({ precision: 3 }),
  })
  .strict()
  .refine(({ account, target }) => {
    const thing = parseRef(target.ref);
    return thing !== null && (!('account' in thing) || thing.account === account);
  }, 'the target belongs to another account')
  .refine(({ quotedAt, deadline }) => Date.parse(deadline) > Date.parse(quotedAt), 'the deadline is before the quote');
export type Guard = z.infer<typeof guardSchema>;
