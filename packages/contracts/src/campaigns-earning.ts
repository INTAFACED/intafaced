import { z } from 'zod';
import { asset, campaignDecimal, id } from './campaigns-base.js';

export const EARNING_TRIGGERS = {
  'trade.fill.settled': { label: 'A spot fill settles', names: ['amount', 'fee', 'qty'] },
  'pay.deposit_credit.posted': { label: 'A crypto deposit is credited', names: ['amount'] },
  'bank.card_cashback.earned': { label: 'Card spend earns cashback', names: ['amount', 'cashback'] },
} as const;
export type EarningTrigger = keyof typeof EARNING_TRIGGERS;

export const earningRuleSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    trigger: z.string().max(64),
    minAmount: campaignDecimal.nullable().default(null),
    formula: z.string().trim().min(1).max(200),
    effect: z.enum(['incentive', 'points']).optional(),
  })
  .strict();
export type EarningRule = z.infer<typeof earningRuleSchema>;
export type EarningEffect = NonNullable<EarningRule['effect']>;

export const earningEvaluateInputSchema = z
  .object({
    id,
    trigger: z.string().max(64),
    values: z.record(z.string().max(16), campaignDecimal),
  })
  .strict();
export type EarningEvaluateInput = z.infer<typeof earningEvaluateInputSchema>;

export const earningEvaluationResultSchema = z.discriminatedUnion('outcome', [
  z.object({
    outcome: z.literal('gives'),
    rule: z.string(),
    effect: z.literal('incentive'),
    amount: campaignDecimal,
    asset: asset.nullable(),
  }),
  z.object({
    outcome: z.literal('nothing'),
    rule: z.string(),
    effect: z.enum(['incentive', 'points']),
    reason: z.enum(['other_trigger', 'below_condition', 'zero']),
  }),
  z.object({
    outcome: z.literal('refused'),
    rule: z.string(),
    effect: z.literal('points'),
    code: z.literal('owner.decision'),
    question: z.string(),
  }),
]);
export type EarningEvaluationResult = z.infer<typeof earningEvaluationResultSchema>;

export const earningEvaluationSchema = z.object({
  campaignId: id,
  trigger: z.string(),
  results: z.array(earningEvaluationResultSchema),
});
export type EarningEvaluation = z.infer<typeof earningEvaluationSchema>;
