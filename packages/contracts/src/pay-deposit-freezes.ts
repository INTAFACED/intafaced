import { z } from 'zod';

const freezeFields = {
  id: z.string(),
  userId: z.string(),
  networkId: z.string(),
  address: z.string(),
};

export const depositFreezeViewSchema = z
  .object({
    ...freezeFields,
    reason: z.string(),
    frozenBy: z.string(),
    frozenAt: z.string(),
    unfrozenBy: z.string().nullable(),
    unfreezeApprover: z.string().nullable(),
    unfreezeReason: z.string().nullable(),
    unfrozenAt: z.string().nullable(),
  })
  .strict();
export type DepositFreezeView = z.infer<typeof depositFreezeViewSchema>;

export const depositFreezeResultSchema = z
  .object({ freeze: depositFreezeViewSchema, held: z.number().int(), creditedUntouched: z.number().int() })
  .strict();
export const depositUnfreezeResultSchema = z
  .object({ freeze: depositFreezeViewSchema, released: z.number().int(), credited: z.number().int() })
  .strict();

const depositCountSchema = z.number().int().nonnegative();
const freezeAnswerViewSchema = z.object(freezeFields);

export const depositFreezeAnswerSchema = z.object({
  freeze: freezeAnswerViewSchema,
  held: depositCountSchema,
  creditedUntouched: depositCountSchema,
});
export type DepositFreezeAnswer = z.infer<typeof depositFreezeAnswerSchema>;

export const depositUnfreezeAnswerSchema = z
  .object({ freeze: freezeAnswerViewSchema, released: depositCountSchema, credited: depositCountSchema })
  .refine((a) => a.credited <= a.released, { message: 'more deposits credited than released', path: ['credited'] });
export type DepositUnfreezeAnswer = z.infer<typeof depositUnfreezeAnswerSchema>;
