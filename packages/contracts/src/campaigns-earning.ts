import { z } from 'zod';
import { campaignDecimal } from './campaigns-base.js';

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
