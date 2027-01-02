import { z } from 'zod';
import { defineProcedure } from './procedure.js';

const line = z.object({
  id: z.string(),
  at: z.string().datetime(),
  amount: z.string(),
  kind: z.enum([
    'came',
    'sent',
    'bill_aside',
    'bill_back',
    'bank_aside',
    'bank_back',
    // For a shop's QRIS code, what the shop gave back, and what came back because the payment didn't count.
    'shop_aside',
    'shop_back',
    'shop_undone',
    'space_in',
    'space_back',
    'card_held',
    'card_back',
    'bought_free',
    'own_wallet',
    'other',
  ]),
  name: z.string().nullable(),
  ref: z
    .discriminatedUnion('is', [
      z.object({ is: z.literal('network'), transaction: z.string(), log: z.string() }),
      z.object({ is: z.literal('own_move'), id: z.string() }),
    ])
    .nullable(),
});
/** Free USDC in Spending at UTC midnight and at the end of this day so far. Spending already set aside is counted separately. */
export const BANK_SPENDING_DAY = defineProcedure({
  service: 'svc-bank',
  module: 'bank',
  transport: 'trpc',
  refusals: {},
  name: 'bank.spendingDay',
  kind: 'query',
  path: 'spendingDay',
  access: { caller: 'scope', scope: 'bank:read', module: 'bank' },
  input: z.object({ day: z.string().regex(/^\d{4}-\d\d-\d\d$/) }).strict(),
  output: z.discriminatedUnion('held', [
    // Only explicit absence makes Spending count as zero in the day's total.
    z.object({ held: z.literal(false), noAccount: z.literal(true).optional() }),
    z.object({
      held: z.literal(true),
      day: z.string(),
      until: z.string().datetime(),
      opening: z.string(),
      closing: z.string(),
      openingAside: z.string(),
      closingAside: z.string(),
      changes: z.array(line),
      fromAside: z.array(line),
    }),
  ]),
  samples: [
    { verdict: 'accept', input: { day: '2027-01-01' } },
    { verdict: 'refuse', input: { day: 'today' } },
    { verdict: 'refuse', input: { day: '2027-01-01', user: 'other' } },
  ],
});
